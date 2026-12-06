/**
 * The specs are written against the German texts (the source language, see i18n.ts), while a browser without a
 * choice starts in English: every spec file starts in German.
 */
try {
  localStorage.setItem('scr.lang', 'de');
} catch {
  // no storage in this environment: the specs that need German set it themselves
}
