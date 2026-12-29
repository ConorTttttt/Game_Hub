import { describe, expect, it } from 'vitest';

import { isMossUiMediaRequest } from './mossUiMediaPolicy';

const PACKAGED = 'moss://admin.renderer/index.html';
const DEV = 'http://localhost:5173/';

describe('isMossUiMediaRequest', () => {
  it('accepts an audio-only request from the main window renderer (packaged)', () => {
    expect(
      isMossUiMediaRequest({
        fromMainWindow: true,
        requestingUrl: 'moss://admin.renderer/index.html#foo',
        mainWindowUrl: PACKAGED,
        mediaTypes: ['audio'],
      }),
    ).toBe(true);
  });

  it('accepts an audio-only request from the dev renderer origin', () => {
    expect(
      isMossUiMediaRequest({
        fromMainWindow: true,
        requestingUrl: 'http://localhost:5173/index.html',
        mainWindowUrl: DEV,
        mediaTypes: ['audio'],
      }),
    ).toBe(true);
  });

  it('accepts a camera request from the main window renderer', () => {
    expect(
      isMossUiMediaRequest({
        fromMainWindow: true,
        requestingUrl: PACKAGED,
        mainWindowUrl: PACKAGED,
        mediaTypes: ['video'],
      }),
    ).toBe(true);
  });

  it('rejects requests from tool iframes in the main window', () => {
    for (const requestingUrl of ['applet://abc/index.html', 'cross-group://xyz/index.html']) {
      expect(
        isMossUiMediaRequest({
          fromMainWindow: true,
          requestingUrl,
          mainWindowUrl: PACKAGED,
          mediaTypes: ['audio'],
        }),
      ).toBe(false);
      expect(
        isMossUiMediaRequest({
          fromMainWindow: true,
          requestingUrl,
          mainWindowUrl: PACKAGED,
          mediaTypes: ['video'],
        }),
      ).toBe(false);
    }
  });

  it('rejects requests for both at once or without a media type', () => {
    for (const mediaTypes of [['audio', 'video'], ['screen'], [], undefined]) {
      expect(
        isMossUiMediaRequest({
          fromMainWindow: true,
          requestingUrl: PACKAGED,
          mainWindowUrl: PACKAGED,
          mediaTypes,
        }),
      ).toBe(false);
    }
  });

  it('rejects requests from other windows', () => {
    expect(
      isMossUiMediaRequest({
        fromMainWindow: false,
        requestingUrl: PACKAGED,
        mainWindowUrl: PACKAGED,
        mediaTypes: ['audio'],
      }),
    ).toBe(false);
  });

  it('rejects unparseable URLs', () => {
    expect(
      isMossUiMediaRequest({
        fromMainWindow: true,
        requestingUrl: 'not a url',
        mainWindowUrl: PACKAGED,
        mediaTypes: ['audio'],
      }),
    ).toBe(false);
  });
});
