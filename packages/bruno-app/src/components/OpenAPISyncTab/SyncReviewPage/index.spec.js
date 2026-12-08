import '@testing-library/jest-dom';
import React from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { ThemeProvider } from 'styled-components';
import { fireEvent, render, screen } from '@testing-library/react';
import themes from 'themes/index';
import openapiSyncReducer from 'providers/ReduxStore/slices/openapi-sync';
import SyncReviewPage from './index';

const pets = { id: 'GET:/pets', method: 'GET', path: '/pets', name: 'List pets' };
const specDrift = { added: [], modified: [pets], removed: [], newSpec: { openapi: '3.0.0', paths: {} } };

const renderReview = (store, {
  edited = [],
  conflictingFields = [],
  collectionDrift = { edited, modified: edited, missing: [], localOnly: [] },
  isLoading = false,
  specDriftOverride = null
} = {}) => {
  const onApplySync = jest.fn();
  const utils = render(
    <Provider store={store}>
      <ThemeProvider theme={themes.light}>
        <SyncReviewPage
          specDrift={specDriftOverride || specDrift}
          remoteDrift={{ modified: [{ ...pets, conflictingFields }], missing: [], localOnly: [], inSync: [] }}
          collectionDrift={collectionDrift}
          collectionPath="/collections/pets"
          collectionUid="pets"
          newSpec={specDrift.newSpec}
          isSyncing={false}
          isLoading={isLoading}
          onApplySync={onApplySync}
        />
      </ThemeProvider>
    </Provider>
  );
  return { ...utils, onApplySync };
};

const createStore = () => configureStore({ reducer: { openapiSync: openapiSyncReducer } });

describe('SyncReviewPage', () => {
  it('gives an endpoint the usual Update choice once it stops being a conflict', () => {
    const store = createStore();

    const conflict = renderReview(store, { edited: [pets] });
    expect(screen.getByTestId('openapi-sync-apply')).toBeDisabled();
    conflict.unmount();

    const { onApplySync } = renderReview(store);
    expect(screen.getByTestId('openapi-sync-decision-accept')).toHaveClass('selected');

    fireEvent.click(screen.getByTestId('openapi-sync-apply'));
    fireEvent.click(screen.getByTestId('openapi-sync-confirm'));

    expect(onApplySync.mock.calls[0][0].specUpdates.map(({ id }) => id)).toEqual([pets.id]);
  });

  it('leaves a later conflict unresolved instead of keeping the default Update', () => {
    const store = createStore();

    const update = renderReview(store);
    expect(screen.getByTestId('openapi-sync-decision-accept')).toHaveClass('selected');
    update.unmount();

    renderReview(store, { conflictingFields: ['name'] });
    expect(screen.getByTestId('openapi-sync-decision-accept')).not.toHaveClass('selected');
    expect(screen.getByTestId('openapi-sync-apply')).toBeDisabled();
  });

  it.each([
    ['a check is running', { isLoading: true }],
    ['the collection changes are reloading', { collectionDrift: null }]
  ])('keeps Sync disabled while %s', (_state, review) => {
    renderReview(createStore(), review);

    expect(screen.getByTestId('openapi-sync-apply')).toBeDisabled();
  });

  it('enables Sync once the review has loaded', () => {
    renderReview(createStore());

    expect(screen.getByTestId('openapi-sync-apply')).toBeEnabled();
  });

  it('remembers a choice the user made when the page opens again', () => {
    const store = createStore();

    const first = renderReview(store);
    fireEvent.click(screen.getByTestId('openapi-sync-decision-keep'));
    first.unmount();

    renderReview(store);
    expect(screen.getByTestId('openapi-sync-decision-keep')).toHaveClass('selected');
  });

  it('shows combined-auth endpoints as blocked and keeps Sync disabled so the auth requirement is never downgraded', () => {
    const blockedEndpoint = {
      id: 'GET:/double-locked',
      method: 'GET',
      path: '/double-locked',
      schemeNames: ['bearerAuth', 'apiKeyAuth'],
      reason: 'Requires bearerAuth + apiKeyAuth at the same time, but a Bruno request supports a single auth mode'
    };
    renderReview(createStore(), {
      specDriftOverride: {
        added: [],
        modified: [],
        removed: [],
        newSpec: { openapi: '3.0.0', paths: {} },
        blockedAuthEndpoints: [blockedEndpoint]
      }
    });

    const row = screen.getByTestId('openapi-sync-blocked-auth-GET:/double-locked');
    expect(row).toBeInTheDocument();
    expect(row).toHaveTextContent('bearerAuth + apiKeyAuth');
    expect(screen.getByTestId('openapi-sync-blocked-auth-badge')).toBeInTheDocument();

    const applyButton = screen.getByTestId('openapi-sync-apply');
    expect(applyButton).toBeDisabled();
    expect(applyButton).toHaveTextContent('Blocked: 1 endpoint cannot be synced');
    // A blocked row offers no accept/keep decision that could apply the downgrade.
    expect(screen.queryByTestId('openapi-sync-decision-accept')).not.toBeInTheDocument();
  });
});
