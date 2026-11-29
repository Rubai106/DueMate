// Minimal stand-in for next/server's NextResponse, enough for route
// handlers under plain node --test: static json() plus settable headers
// (the auth routes set a session cookie on the response). Test-only.
export class NextResponse extends Response {
  static json(data, init = {}) {
    const headers = new Headers(init.headers ?? {});
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return new NextResponse(JSON.stringify(data), { ...init, headers });
  }
}
