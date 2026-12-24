// Templates that look like HTML: html`<p class="note">${text}</p>`. Values are never read as
// HTML, so a project called "<b>" is shown as that.
import { h } from '/vendor/preact.js';
import htm from '/vendor/htm.js';

export const html = htm.bind(h);
export { createContext, Fragment, render } from '/vendor/preact.js';
export { useCallback, useContext, useEffect, useErrorBoundary, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from '/vendor/hooks.js';

/** Class names from words and conditions: cx('row', open && 'is-open'). */
export const cx = (...names) => names.filter(Boolean).join(' ') || undefined;
