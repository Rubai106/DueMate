// Minimal stand-in for next/server's NextResponse, enough for route
// handlers under plain node --test: static json() plus settable headers
// (the auth routes set a session cookie on the response), and static
// redirect() with a cookies.set() shim (the retailer link route sets
// its session cookie on a redirect — v0.11.2, review item 2c). Test-only.
export class NextResponse extends Response {
  static json(data, init = {}) {
    const headers = new Headers(init.headers ?? {});
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return new NextResponse(JSON.stringify(data), { ...init, headers });
  }

  static next(init = {}) {
    const res = new NextResponse(null, { ...init, status: 200 });
    // Same cookies.set() shim as redirect(): the middleware sets the
    // CSRF cookie on the response it returns (v0.19.0, F-11).
    res.cookies = {
      set(name, value, options = {}) {
        const parts = [`${name}=${value}`];
        if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
        if (options.path) parts.push(`Path=${options.path}`);
        if (options.httpOnly) parts.push("HttpOnly");
        if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
        if (options.secure) parts.push("Secure");
        res.headers.append("Set-Cookie", parts.join("; "));
      },
    };
    return res;
  }

  static redirect(url, init = 302) {
    const status = typeof init === "number" ? init : (init?.status ?? 302);
    const res = new NextResponse(null, { status, headers: { Location: String(url) } });
    // Next's response-cookies API, minimal: set() appends a Set-Cookie
    // header the tests read back with getSetCookie()/get("set-cookie").
    res.cookies = {
      set(name, value, options = {}) {
        const parts = [`${name}=${value}`];
        if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
        if (options.path) parts.push(`Path=${options.path}`);
        if (options.httpOnly) parts.push("HttpOnly");
        if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
        if (options.secure) parts.push("Secure");
        res.headers.append("Set-Cookie", parts.join("; "));
      },
    };
    return res;
  }
}
