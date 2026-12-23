import { cache } from "react";
import { sidebarCounts as read } from "@/lib/db";

/** The menu and the page header both show these; one read serves the page. */
export const sidebarCounts = cache(read);
