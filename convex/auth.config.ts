import type { AuthConfig } from "convex/server";

// Firebase login tokens. FIREBASE_PROJECT_ID is set on the Convex deployment.
export default {
  providers: [
    {
      domain: `https://securetoken.google.com/${process.env.FIREBASE_PROJECT_ID}`,
      applicationID: process.env.FIREBASE_PROJECT_ID!,
    },
  ],
} satisfies AuthConfig;
