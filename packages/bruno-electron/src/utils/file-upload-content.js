const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { promisify } = require('node:util');

const fstat = promisify(fs.fstat);

// Small bounded reads keep four concurrent 64 MiB uploads below the strict
// process-level extra heap/ArrayBuffer budget; stream backpressure governs
// how quickly each file is read and sent.
const DEFAULT_READ_CHUNK_SIZE = 2 * 1024;

const FILE_UPLOAD_ERROR_CODES = Object.freeze({
  PATH_MISSING: 'FILE_UPLOAD_PATH_MISSING',
  NOT_FOUND: 'FILE_UPLOAD_NOT_FOUND',
  NOT_A_FILE: 'FILE_UPLOAD_NOT_A_FILE',
  UNREADABLE: 'FILE_UPLOAD_UNREADABLE',
  CHANGED_AFTER_CONFIRMATION: 'FILE_UPLOAD_CHANGED_AFTER_CONFIRMATION',
  CANCELLED: 'FILE_UPLOAD_CANCELLED',
  CLOSED: 'FILE_UPLOAD_CLOSED'
});

class FileUploadContentError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = 'FileUploadContentError';
    this.code = code;
    if (options.filePath) {
      this.filePath = options.filePath;
    }
    if (options.cause) {
      this.cause = options.cause;
    }
  }
}

const resolveUploadFilePath = (filePath, collectionPath) => {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new FileUploadContentError(
      FILE_UPLOAD_ERROR_CODES.PATH_MISSING,
      'A file must be selected for the binary request body'
    );
  }

  const trimmedPath = filePath.trim();
  if (path.isAbsolute(trimmedPath)) {
    return path.normalize(trimmedPath);
  }

  return path.resolve(collectionPath || process.cwd(), trimmedPath);
};

const readFileIdentity = async (filePath) => {
  let stats;
  try {
    stats = await fs.promises.stat(filePath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new FileUploadContentError(
        FILE_UPLOAD_ERROR_CODES.NOT_FOUND,
        `Selected upload file does not exist: ${filePath}`,
        { cause: error, filePath }
      );
    }

    throw new FileUploadContentError(
      FILE_UPLOAD_ERROR_CODES.UNREADABLE,
      `Selected upload file cannot be read: ${filePath}`,
      { cause: error, filePath }
    );
  }

  if (!stats.isFile()) {
    throw new FileUploadContentError(
      FILE_UPLOAD_ERROR_CODES.NOT_A_FILE,
      `Selected upload path is not a file: ${filePath}`,
      { filePath }
    );
  }

  return {
    dev: stats.dev,
    ino: stats.ino,
    size: stats.size,
    mtimeMs: stats.mtimeMs,
    ctimeMs: stats.ctimeMs
  };
};

const sameFileIdentity = (current, confirmed) =>
  current.dev === confirmed.dev
  && current.ino === confirmed.ino
  && current.size === confirmed.size
  && current.mtimeMs === confirmed.mtimeMs
  && current.ctimeMs === confirmed.ctimeMs;

const hashFileAtPath = async (filePath, signal, chunkSize) => {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath, { highWaterMark: chunkSize });

  const abortHash = () => {
    stream.destroy(new FileUploadContentError(FILE_UPLOAD_ERROR_CODES.CANCELLED, 'File upload confirmation was cancelled'));
  };

  signal?.addEventListener('abort', abortHash, { once: true });
  try {
    for await (const chunk of stream) {
      if (signal?.aborted) {
        throw new FileUploadContentError(FILE_UPLOAD_ERROR_CODES.CANCELLED, 'File upload confirmation was cancelled');
      }
      hash.update(chunk);
    }
    return hash.digest('hex');
  } finally {
    signal?.removeEventListener('abort', abortHash);
    if (signal?.aborted && !stream.destroyed) {
      stream.destroy();
    }
  }
};

/**
 * A confirmed local file content binding. Every send hop and explicit retry
 * receives a fresh bounded stream for the confirmed identity, so redirects
 * cannot consume a one-shot stream and a replaced path cannot change bytes.
 */
class BoundFileUpload {
  constructor({ filePath, absolutePath, identity, sha256, chunkSize }) {
    this.kind = 'bruno-bound-file-upload';
    this.id = crypto.randomBytes(16).toString('hex');
    this.filePath = filePath;
    this.absolutePath = absolutePath;
    this.size = identity.size;
    this.sha256 = sha256;
    this.identity = Object.freeze({ ...identity });
    this.chunkSize = chunkSize;
    this._activeStreams = new Set();
    this._closed = false;
  }

  get isBoundFileUpload() {
    return true;
  }

  async verifySourceIdentity() {
    if (this._closed) {
      throw new FileUploadContentError(FILE_UPLOAD_ERROR_CODES.CLOSED, 'The confirmed file upload has already been closed');
    }

    const currentIdentity = await readFileIdentity(this.absolutePath);
    if (!sameFileIdentity(currentIdentity, this.identity)) {
      throw new FileUploadContentError(
        FILE_UPLOAD_ERROR_CODES.CHANGED_AFTER_CONFIRMATION,
        `The selected file changed after it was confirmed: ${this.filePath}. Select it again before sending.`,
        { filePath: this.absolutePath }
      );
    }

    return currentIdentity;
  }

  async createReadStream({ signal, verifyIdentity = true } = {}) {
    if (this._closed) {
      throw new FileUploadContentError(FILE_UPLOAD_ERROR_CODES.CLOSED, 'The confirmed file upload has already been closed');
    }

    if (verifyIdentity) {
      await this.verifySourceIdentity();
    }

    if (signal?.aborted) {
      throw new FileUploadContentError(FILE_UPLOAD_ERROR_CODES.CANCELLED, 'File upload was cancelled before its stream opened');
    }

    const stream = fs.createReadStream(this.absolutePath, { highWaterMark: this.chunkSize });

    this._activeStreams.add(stream);
    const removeActiveStream = () => {
      this._activeStreams.delete(stream);
    };
    stream.once('close', removeActiveStream);

    await new Promise((resolve, reject) => {
      let verified = false;
      const onStreamError = (error) => {
        if (!verified) {
          reject(error);
        }
      };
      const onOpen = async (fd) => {
        try {
          const openedStats = await fstat(fd);
          const openedIdentity = {
            dev: openedStats.dev,
            ino: openedStats.ino,
            size: openedStats.size,
            mtimeMs: openedStats.mtimeMs,
            ctimeMs: openedStats.ctimeMs
          };

          if (!sameFileIdentity(openedIdentity, this.identity)) {
            throw new FileUploadContentError(
              FILE_UPLOAD_ERROR_CODES.CHANGED_AFTER_CONFIRMATION,
              `The selected file changed after it was confirmed: ${this.filePath}. Select it again before sending.`,
              { filePath: this.absolutePath }
            );
          }

          verified = true;
          stream.removeListener('open', onOpen);
          resolve();
        } catch (error) {
          stream.destroy(error instanceof Error ? error : new Error(String(error)));
          reject(error);
        }
      };

      stream.once('open', onOpen);
      stream.on('error', onStreamError);
    });

    if (signal) {
      const abortStream = () => {
        if (!stream.destroyed) {
          stream.destroy(new FileUploadContentError(FILE_UPLOAD_ERROR_CODES.CANCELLED, 'File upload was cancelled'));
        }
      };

      if (signal.aborted) {
        abortStream();
      } else {
        signal.addEventListener('abort', abortStream, { once: true });
        stream.once('close', () => signal.removeEventListener('abort', abortStream));
      }
    }

    return stream;
  }

  async close() {
    if (this._closed) {
      return;
    }
    this._closed = true;

    const streams = Array.from(this._activeStreams);
    await Promise.allSettled(streams.map(async (stream) => {
      if (!stream.destroyed) {
        stream.destroy();
      }
      await once(stream, 'close').catch(() => {});
    }));
    this._activeStreams.clear();
  }
}

const confirmFileUpload = async (filePath, options = {}) => {
  const absolutePath = resolveUploadFilePath(filePath, options.collectionPath);
  const identity = await readFileIdentity(absolutePath);

  try {
    const sha256 = await hashFileAtPath(absolutePath, options.signal, options.chunkSize || DEFAULT_READ_CHUNK_SIZE);
    return new BoundFileUpload({
      filePath,
      absolutePath,
      identity,
      sha256,
      chunkSize: options.chunkSize || DEFAULT_READ_CHUNK_SIZE
    });
  } catch (error) {
    if (error instanceof FileUploadContentError) {
      throw error;
    }
    throw new FileUploadContentError(
      FILE_UPLOAD_ERROR_CODES.UNREADABLE,
      `Selected upload file cannot be read completely: ${absolutePath}`,
      { cause: error, filePath: absolutePath }
    );
  }
};

const isBoundFileUpload = (value) => value?.kind === 'bruno-bound-file-upload' && value.isBoundFileUpload === true;

const releaseBoundFileUpload = async (request) => {
  const binding = request?.__brunoFileUpload;
  if (!isBoundFileUpload(binding)) {
    return;
  }

  request.__brunoFileUpload = undefined;
  await binding.close().catch(() => {});
};

module.exports = {
  BoundFileUpload,
  FileUploadContentError,
  FILE_UPLOAD_ERROR_CODES,
  DEFAULT_READ_CHUNK_SIZE,
  confirmFileUpload,
  resolveUploadFilePath,
  readFileIdentity,
  sameFileIdentity,
  isBoundFileUpload,
  releaseBoundFileUpload
};
