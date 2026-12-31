/** Strings of attached files: their cards, players and the viewer (05 "Attachments"). */
export const fileStrings = {
  "files.kind.picture": "Picture",
  "files.kind.video": "Video",
  "files.kind.audio": "Sound",
  "files.kind.pdf": "PDF",
  "files.kind.word": "Word",
  "files.kind.sheets": "Excel",
  "files.kind.slides": "PowerPoint",
  "files.kind.table": "Table",
  "files.kind.markdown": "Markdown",
  "files.kind.text": "Text",
  "files.kind.page": "HTML",
  "files.kind.archive": "Archive",
  "files.kind.old": "Old Office file",
  "files.kind.other": "File",

  "files.loadingPercent": "Loading… {percent}%",
  "files.waiting": "Not ready yet, still trying…",
  "files.failed": "We couldn't load this file",
  "files.failedBody":
    "It may still be on its way. Check your connection and try again.",
  "files.again": "Try again",
  "files.againFor": "Try again to load {name}",

  "files.play": "Play {name}",
  "files.playVideo": "Play {name}, {length}",
  "files.cantPlay": "This browser can't play it",
  "files.cantPlayLong":
    "This browser can't play this file. Download it to open it in another app.",
  "files.cantShowPicture":
    "This browser can't show this picture. Download it to open it in another app.",

  "files.viewer.failed": "We couldn't open this file",
  "files.viewer.failedBody":
    "Check your connection and try again. If that doesn't help, reload the page: there may be a new version.",
  "files.close": "Close",
  "files.back": "Back to {name}",
  "files.inside": "in {name}",
  "files.empty": "This file is empty.",
  "files.cantLong":
    "We couldn't show this file. Download it to open it in another app.",
  "files.onlyDownload":
    "This kind of file can't be shown here. Download it to open it.",
  "files.onlyDownloadOld":
    "Office files from before 2007 can't be shown here. Download it to open it.",
  "files.tooLarge":
    "This file is too large to show it here. Download it to open it.",
  "files.cant": "We couldn't show this file",
  "files.download": "Download",
  "files.download.what": "download {name}",
  "files.zoomIn": "Zoom in",
  "files.zoomOut": "Zoom out",
  "files.zoomReset": "Zoom {percent}%, back to the usual size",
  "files.rotate": "Rotate",
  "files.source": "Show it as it is written",
  "files.meant": "Show it as it is meant",
  "files.wrap": "Wrap long lines",
  "files.copyText": "Copy the text",
  "files.copyPicture": "Copy the picture",
  "files.copied": "Copied",
  "files.copyFailed": "Copying didn't work",
  "files.goesOn": "This file goes on. Download it to see all of it.",

  "files.risky.title": "Download {name}?",
  "files.risky.body":
    "Files like this can run code on your computer. Open it only if you trust who attached it and expected this file.",
  "files.risky.confirm": "Download anyway",

  "files.page": "Page {page}",
  "files.pageOf": "{page, number} of {count, number}",
  "files.toPage": "To page {page}",
  "files.pageShape": "Page {page} is too long or too wide to show it here.",
  "files.pageFailed": "This page can't be shown here.",
  "files.pdfTooMuch":
    "There is too much in this PDF to show it here. Download it instead.",
  "files.notes": "Notes",
  "files.slide": "Slide {page}",

  "files.sheets": "Sheets",
  "files.sheet": "Sheet {number}",
  "files.sheet.empty": "There is nothing in this table.",
  "files.sheet.none": "There are no tables in this file.",
  "files.sheet.cut": "This table goes on. Download the file to see all of it.",
  "files.sheet.hidden": "Hidden rows and columns are left out.",
  "files.sheet.emptyCell": "Empty",

  "files.archive.empty": "There are no files in this archive.",
  "files.archive.count":
    "{count, plural, one {# file} other {# files}}, {size} unpacked",
  "files.archive.find": "Find a file",
  "files.archive.none": "No file has that in its name.",
  "files.archive.cut": "There are more files in it than are listed here.",
  "files.archive.more":
    "And {count, number} more. Search for a name to find them.",
  "files.archive.locked": "Needs a password",
} as const;
