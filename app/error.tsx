"use client";
import ErrorScreen from "./ErrorScreen";

// A full reload, not only React's reset: a failed server page is asked for again.
export default function PageError({ error }: { error: Error & { digest?: string } }) {
  return <ErrorScreen reset={() => window.location.reload()} code={error.digest} />;
}
