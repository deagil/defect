/**
 * Where to go after signing in: the `next` in an address such as `/sign-in?next=/invoices`. Anyone can make
 * such a link, so a page of another site is not taken.
 */
export function nextPage(address: string): string {
  const here = new URL(address);
  // Read as the browser would read it, because "/\t/example.com" is another site too.
  const wanted = here.searchParams.get("next") ?? "/";
  const next = URL.canParse(wanted, here) ? new URL(wanted, here) : here;
  return next.origin === here.origin && next.pathname !== here.pathname ? next.href : `${here.origin}/`;
}
