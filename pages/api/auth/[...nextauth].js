import NextAuth from "next-auth";
import GoogleProvider from "next-auth/providers/google";

// Google sign-in for the staff dashboard (/dashboard) only. Students never
// use it: they come in from the portal (pages/api/session.js).
//
// Only a verified avantifellows.org Google account gets a session. That is
// not the access check: the dashboard's data API (pages/api/dashboard/data.js)
// also needs the email on the snapshot's list of people. `hd` below only
// steers Google's account chooser; the signIn callback is the check.
export const authOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      authorization: {
        params: { hd: "avantifellows.org", prompt: "select_account" },
      },
    }),
  ],
  secret: process.env.NEXTAUTH_SECRET,
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  callbacks: {
    signIn({ account, profile }) {
      return (
        account?.provider === "google" &&
        profile?.email_verified === true &&
        /@avantifellows\.org$/i.test(profile?.email || "")
      );
    },
    jwt({ token, profile }) {
      if (profile?.email) token.email = profile.email.toLowerCase();
      return token;
    },
  },
  // sign-in and its errors stay on the dashboard page
  pages: { signIn: "/dashboard", error: "/dashboard" },
};

export default NextAuth(authOptions);
