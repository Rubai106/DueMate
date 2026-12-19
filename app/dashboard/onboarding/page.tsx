import { redirect } from "next/navigation";

// v0.25.0 — Getting Started lives in Settings · Setup & integrations (and on
// Today until the four steps are done). Old links keep working.
export default function OnboardingRedirect() {
  redirect("/dashboard/settings");
}
