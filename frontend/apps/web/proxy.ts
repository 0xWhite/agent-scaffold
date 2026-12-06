import {
  LOCALE_COOKIE,
  LOCALE_HEADER,
  isLocale,
  localePath,
  resolveDefaultLocale,
} from "@zomeli/i18n";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_FILE_RE = /\.[^/]+$/;

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    pathname.startsWith("/api/") ||
    pathname === "/api" ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/favicon") ||
    PUBLIC_FILE_RE.test(pathname)
  ) {
    return NextResponse.next();
  }

  const firstSegment = pathname.split("/")[1];
  if (isLocale(firstSegment)) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set(LOCALE_HEADER, firstSegment);
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    if (request.cookies.get(LOCALE_COOKIE)?.value !== firstSegment) {
      response.cookies.set(LOCALE_COOKIE, firstSegment, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
      });
    }
    return response;
  }

  const cookieLocale = request.cookies.get(LOCALE_COOKIE)?.value;
  const targetLocale = isLocale(cookieLocale)
    ? cookieLocale
    : resolveDefaultLocale(
        request.headers.get("accept-language"),
        process.env.NEXT_PUBLIC_DEFAULT_LOCALE,
      );

  const destination = new URL(`${localePath(targetLocale, pathname)}${search}`, request.url);
  return NextResponse.redirect(destination);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
