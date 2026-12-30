import { describe, it, expect } from 'vitest';
import { withoutMossHtmlHandler } from './linuxMimeapps';

describe('withoutMossHtmlHandler', () => {
  it('drops a text/html default that names a Moss desktop entry', () => {
    const before = [
      '[Default Applications]',
      'text/html=gamehub.desktop',
      'x-scheme-handler/weave-0.15=gamehub.desktop',
      '',
    ].join('\n');
    expect(withoutMossHtmlHandler(before)).toBe(
      ['[Default Applications]', 'x-scheme-handler/weave-0.15=gamehub.desktop', ''].join('\n'),
    );
  });

  it('removes only the Moss entries from a text/html handler list', () => {
    const before = [
      '[Added Associations]',
      'text/html=gamehub.desktop;firefox.desktop;gamehub.desktop;',
    ].join('\n');
    expect(withoutMossHtmlHandler(before)).toBe(
      ['[Added Associations]', 'text/html=firefox.desktop;'].join('\n'),
    );
  });

  it('returns null when no text/html line names Moss', () => {
    const content = [
      '[Default Applications]',
      'text/html=firefox.desktop',
      'x-scheme-handler/weave-0.16=gamehub.desktop',
    ].join('\n');
    expect(withoutMossHtmlHandler(content)).toBeNull();
  });

  it('leaves non-html Moss entries and other mime types alone', () => {
    const content = [
      '[Default Applications]',
      'x-scheme-handler/weave-0.16=gamehub.desktop',
      'text/plain=gamehub.desktop',
    ].join('\n');
    expect(withoutMossHtmlHandler(content)).toBeNull();
  });

  it('preserves CRLF-free files byte for byte apart from the removed entries', () => {
    const before = '[Default Applications]\ntext/html=gamehub.desktop\n\n[Other]\nk=v\n';
    expect(withoutMossHtmlHandler(before)).toBe('[Default Applications]\n\n[Other]\nk=v\n');
  });
});
