"use client";
import "./globals.css";
import ErrorScreen from "./ErrorScreen";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return <html lang="en"><body className="bg-surface"><ErrorScreen reset={() => window.location.reload()} code={error.digest} /></body></html>;
}
