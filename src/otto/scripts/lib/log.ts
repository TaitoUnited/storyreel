// What the scripts print can hold text from outside: a page, a server's answer, a browser's error.

/** Such a text as part of one log line: its line breaks become spaces, and control characters, the escape character included, go. */
export const oneLine = (s: string) => s.replace(/\s*\r?\n\s*/g, ' ').replace(/[\n\r\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
