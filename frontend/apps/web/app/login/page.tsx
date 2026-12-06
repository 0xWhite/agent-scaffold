import { LOCALE_COOKIE, isLocale, localePath, resolveDefaultLocale } from "@zomeli/i18n";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

export default async function LoginRedirectPage() {
  const jar = await cookies();
  const fromCookie = jar.get(LOCALE_COOKIE)?.value;
  const hdrs = await headers();
  const locale = isLocale(fromCookie)
    ? fromCookie
    : resolveDefaultLocale(
        hdrs.get("accept-language"),
        process.env.NEXT_PUBLIC_DEFAULT_LOCALE,
      );
  redirect(localePath(locale, "/login"));
}
