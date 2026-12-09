const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it, expect, afterEach } = require('@jest/globals');

const {
  confirmFileUpload,
  FILE_UPLOAD_ERROR_CODES
} = require('../../src/utils/file-upload-content');

const tempRoots = [];

const createTempRoot = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-file-upload-spec-'));
  tempRoots.push(root);
  return root;
};

const hashBuffer = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

const collectStream = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

afterEach(() => {
  while (tempRoots.length) {
    fs.rmSync(tempRoots.pop(), { recursive: true, force: true, maxRetries: 3, retryDelay: 10 });
  }
});

describe('file-upload-content', () => {
  it('resolves relative paths against the collection path', async () => {
    const collectionPath = createTempRoot();
    const filePath = path.join(collectionPath, 'upload.bin');
    const content = Buffer.from('relative file content');
    fs.writeFileSync(filePath, content);

    const binding = await confirmFileUpload('upload.bin', { collectionPath });

    expect(binding.absolutePath).toBe(filePath);
    expect(binding.size).toBe(content.length);
    expect(binding.sha256).toBe(hashBuffer(content));
    await binding.close();
  });

  it('fails explicitly when the selected file is missing', async () => {
    const root = createTempRoot();

    await expect(confirmFileUpload(path.join(root, 'missing.bin')))
      .rejects.toMatchObject({ code: FILE_UPLOAD_ERROR_CODES.NOT_FOUND });
  });

  it('fails when the selected path is a directory', async () => {
    const root = createTempRoot();

    await expect(confirmFileUpload(root))
      .rejects.toMatchObject({ code: FILE_UPLOAD_ERROR_CODES.NOT_A_FILE });
  });

  it('provides replayable streams with the confirmed length and SHA-256', async () => {
    const root = createTempRoot();
    const filePath = path.join(root, 'repeatable.bin');
    const content = Buffer.from('abcdefghij'.repeat(20_000));
    fs.writeFileSync(filePath, content);

    const binding = await confirmFileUpload(filePath);
    const firstStream = await binding.createReadStream();
    const firstBody = await collectStream(firstStream);
    const secondStream = await binding.createReadStream();
    const secondBody = await collectStream(secondStream);

    expect(binding.size).toBe(content.length);
    expect(binding.sha256).toBe(hashBuffer(content));
    expect(hashBuffer(firstBody)).toBe(binding.sha256);
    expect(hashBuffer(secondBody)).toBe(binding.sha256);
    expect(secondBody.equals(content)).toBe(true);

    await binding.close();
  });

  it('rejects a source replaced after confirmation and accepts a fresh confirmation', async () => {
    const root = createTempRoot();
    const filePath = path.join(root, 'mutable.bin');
    const original = Buffer.from('original confirmed bytes');
    const replacement = Buffer.from('replacement bytes');
    fs.writeFileSync(filePath, original);

    const binding = await confirmFileUpload(filePath);
    const replacementPath = path.join(root, 'replacement.bin');
    fs.writeFileSync(replacementPath, replacement);
    fs.renameSync(replacementPath, filePath);

    await expect(binding.createReadStream())
      .rejects.toMatchObject({ code: FILE_UPLOAD_ERROR_CODES.CHANGED_AFTER_CONFIRMATION });
    await binding.close();

    const rebound = await confirmFileUpload(filePath);
    const stream = await rebound.createReadStream();
    const body = await collectStream(stream);

    expect(body.equals(replacement)).toBe(true);
    expect(rebound.sha256).toBe(hashBuffer(replacement));
    await rebound.close();
  });

  it('destroys an active stream when its abort signal fires', async () => {
    const root = createTempRoot();
    const filePath = path.join(root, 'cancel.bin');
    fs.writeFileSync(filePath, Buffer.alloc(256 * 1024, 7));

    const binding = await confirmFileUpload(filePath);
    const controller = new AbortController();
    const stream = await binding.createReadStream({ signal: controller.signal });
    const closed = new Promise((resolve) => stream.on('close', resolve));

    controller.abort();
    await closed;

    expect(stream.destroyed).toBe(true);
    await binding.close();
  });
});
