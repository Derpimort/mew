/* SEC 5b (task 163): the ways MEW names a block in its own words, in one place.
   modelCopy.ts finds a calendar's event in MEW's lines by each form listed here, so
   it can quote it for the model. blockNames.test.ts reads the app's code and fails on
   a way of rendering a title that this list does not hold. Case is not a form of its
   own: the renderer finds a name whatever its case, so a lowered or capitalised name
   needs no entry. Shortening with an ellipsis happens only in screen-only code (the
   tray, the tool cards, the search palette); the test holds that too. */

/** the words before an em dash: "Standup" for "Standup — Q3 numbers" */
export const shortName = (title: string) => title.split('—')[0].trim()

/** the short name without a leading article: "board sync" for "The board sync" */
export const bareName = (title: string) =>
  title
    .split('—')[0]
    .replace(/^\s*(the|my|a|an)\s+/i, '')
    .trim() || title.trim()

/** every form of a block's title MEW writes where the model may read it */
export const NAME_FORMS: readonly ((title: string) => string)[] = [
  (title) => title,
  shortName,
  bareName,
]
