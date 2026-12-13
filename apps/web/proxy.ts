import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export default process.env.NEXT_PUBLIC_DEMO_MODE === "true" || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
  ? () => NextResponse.next()
  : clerkMiddleware();

export const config = { matcher: ["/", "/library/:path*", "/s/:code", "/__clerk/(.*)"] };
