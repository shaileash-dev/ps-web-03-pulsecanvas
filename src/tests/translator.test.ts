import { describe, expect, it } from 'vitest';
import { LANGUAGES, translator } from '../i18n/translator';

describe('Multilingual Sticky Note Translator', () => {
  it('returns original text when preferred language is off', () => {
    const res = translator.getDisplayText('New Idea', 'off', false);
    expect(res).toEqual({ text: 'New Idea', translated: false });
  });

  it('translates starter board phrases offline for each participant language', () => {
    const hi = translator.getDisplayText('New Idea', 'hi', false);
    const es = translator.getDisplayText('New Idea', 'es', false);
    const ja = translator.getDisplayText('New Idea', 'ja', false);

    expect(hi.translated).toBe(true);
    expect(hi.text).toBe('नया विचार');
    expect(es.translated).toBe(true);
    expect(es.text).toBe('Nueva Idea');
    expect(ja.translated).toBe(true);
    expect(ja.text).toBe('新しいアイデア');
  });

  it('exposes supported language options including English, Hindi, Spanish, and Japanese', () => {
    const codes = LANGUAGES.map((l) => l.code);
    expect(codes).toContain('off');
    expect(codes).toContain('en');
    expect(codes).toContain('hi');
    expect(codes).toContain('es');
    expect(codes).toContain('ja');
  });
});
