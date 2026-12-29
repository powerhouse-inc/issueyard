// Strings of the box that takes files, and of the files on their way up. A key lives in one area file only (areas.test.ts).
export const uploadStrings = {
  "uploads.bar": "Drop files here, paste, or choose",
  "uploads.bar.touch": "Add photos or files",
  "uploads.drop": "Drop files here",
  "uploads.drop.over": "Let go to add them",
  "uploads.list": "Files on their way up",
  "uploads.upOf": "{up, number} of {count, number} files are up",
  "uploads.show": "Show them",

  "uploads.waits": "Waits",
  "uploads.looks": "Trying how small it gets",
  "uploads.making": "Making it smaller",
  "uploads.preparing": "Getting it ready",
  "uploads.uploading": "Uploading {percent}%",
  "uploads.adding": "Almost there",
  "uploads.done": "It is up",
  "uploads.part": "{what}, {percent}%",
  "uploads.withLeft": "{what}, {left}",
  "uploads.left.few": "a few seconds left",
  "uploads.left.seconds": "about {count, number} seconds left",
  "uploads.left.minutes":
    "about {count, plural, one {# minute} other {# minutes}} left",
  "uploads.sizes": "{was} → {size}",
  "uploads.lowered": "{size}, {lowered}",

  "uploads.size.label": "Size of {name}",
  "uploads.size.original": "Original",
  "uploads.size.originalTooLarge": "Original, too large",
  "uploads.size.picture": "Smaller",
  "uploads.size.hd": "HD, 1080p",
  "uploads.size.small": "Small, 720p",
  "uploads.size.smallest": "Smallest, 480p",
  "uploads.size.tooLarge": "{size}, too large",
  "uploads.size.about": "{size}, about {bytes}",

  "uploads.asks": "It may say where it was taken, and that can't be taken out.",
  "uploads.asks.anyway": "Attach anyway",
  "uploads.remove": "Remove {name}",
  "uploads.again": "Try again",
  "uploads.again.name": "Try {name} again",
  "uploads.error.empty": "This file is empty.",
  "uploads.error.tooLarge":
    "{size} is too large. The most is {limit} for {kind, select, picture {a picture} other {a file}}.",
  "uploads.error.failed": "It didn't go up. Look at your connection.",
  "uploads.error.tooLargeHere": "The server doesn't take a file this large.",
  "uploads.full":
    "An issue holds {max, number} files. {count, plural, one {# more was} other {# more were}} left out: {names}",
  "uploads.dismiss": "Dismiss",
  "uploads.textFull":
    "{name} is attached, but the text is too long to show it there.",

  "uploads.heard": "{name}: {what}",
  "uploads.heard.ready": "{name} is up, {size}",
  "uploads.heard.smaller": "{name} is up, {was}, now {size}",

  "uploads.wait.create":
    "The issue is created as soon as its files are up. Keep this window open.",
  "uploads.wait.button":
    "{count, plural, one {Waiting for # file} other {Waiting for # files}}",
  "uploads.wait.failed":
    "{count, plural, one {A file} other {Some files}} didn't go up. Try again, or remove {count, plural, one {it} other {them}}.",
  "uploads.wait.asks": "A file waits for your answer.",
  "uploads.wait.comment":
    "You can send this once its files are up, or removed.",
  "uploads.wait.plan": "Editing ends as soon as the files are up.",
} as const;
