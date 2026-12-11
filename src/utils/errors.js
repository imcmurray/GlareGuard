export const INVALID_URL_MESSAGE =
  "That doesn't look like a YouTube link. Paste a youtube.com or youtu.be URL, or an 11-character video ID.";

/** Map a YouTube IFrame API error code to a short user-facing sentence. */
export function playerErrorMessage(code) {
  switch (code) {
    case 2:
      return 'That video ID looks invalid. Check the link and try again.';
    case 5:
      return "This video can't be played in the HTML5 player.";
    case 100:
      return 'This video was not found. It may be private or removed.';
    case 101:
    case 150:
      return "The video's owner doesn't allow it to be played embedded in other sites.";
    default:
      return typeof code === 'number' && Number.isFinite(code)
        ? `This video couldn't be played. (Error ${code})`
        : "This video couldn't be played.";
  }
}
