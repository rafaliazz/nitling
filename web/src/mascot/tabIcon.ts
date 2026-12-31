/** The picture in the tab of the browser. There is no room for two, so only the green one is there. */

const green = `
<path fill="#4dbd8b" stroke="#4dbd8b" stroke-width="3.4" d="M24 5.5C36 5.5 43 15.5 43 27.5C43 37.5 39 42 31.5 42H16.5C9 42 5 37.5 5 27.5C5 15.5 12 5.5 24 5.5Z"/>
<g fill="none" stroke="#17241f" stroke-linecap="round">
<path stroke-width="3.6" d="M11.8 24h8.4M16 19.8v8.4M27.8 24h8.4M32 19.8v8.4"/>
<path stroke-width="3" d="M20 32.5q4 4 8 0"/>
</g>`;
const greenWithDot = `
<mask id="gap"><rect width="48" height="48" fill="#fff"/><circle cx="39.6" cy="8.4" r="11.4"/></mask>
<g mask="url(#gap)">${green}</g>
<circle cx="39.6" cy="8.4" r="8.4" fill="#1f6feb"/>`;

/** Adds a blue dot when something waits for you, with a see-through gap around it. */
export function showTabIcon(somethingWaits: boolean) {
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${somethingWaits ? greenWithDot : green}</svg>`;
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;
  link.href = `data:image/svg+xml,${encodeURIComponent(icon)}`;
}
