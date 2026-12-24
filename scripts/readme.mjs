// The README as it goes into a package. Without the repository around it, a link like
// docs/providers.md leads nowhere, so each gets its full address, in the version it belongs to.

/**
 * @param {string} text
 * @param {{ repository: { url: string }, version: string }} about  what package.json says
 */
export function withFullAddresses(text, { repository, version }) {
  const home = repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
  const page = `${home}/blob/v${version}/`;
  const picture = `${home.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/v${version}/`;
  return text
    .replace(/\]\((?!https?:|#)/g, `](${page}`)
    .replace(/\b(src|srcset)="(?!https?:)/g, `$1="${picture}`);
}
