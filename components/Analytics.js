import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Script from "next/script";

// Google Analytics and Microsoft Clarity for the whole site. GA used to load
// only on the predictor form, so a visit that never opened it went uncounted. Test
// copies (a developer's machine, Vercel / Amplify branch previews) don't
// report, so the numbers are real students only.
const GA_ID = "G-FHGVRT52L7";
// Microsoft Clarity (session recordings and heatmaps), same test-copy rule.
const CLARITY_ID = "zq8n59i516";
const isTestCopy = (host) =>
  host === "localhost" ||
  host === "127.0.0.1" ||
  host.endsWith(".vercel.app") ||
  host.endsWith(".amplifyapp.com");

export default function Analytics() {
  const router = useRouter();
  const [on, setOn] = useState(false);
  // A student arriving from the portal has ?launchToken=... in the address
  // bar (a sign-in pass, valid for 15 minutes) until PortalSessionBootstrap
  // swaps it out. Both tools record the page address, so they load only
  // once it is gone.
  const tokenInUrl = !router.isReady || router.query.launchToken !== undefined;
  useEffect(() => {
    if (!on && !tokenInUrl) setOn(!isTestCopy(window.location.hostname));
  }, [on, tokenInUrl]);
  if (!on) return null;
  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
        strategy="afterInteractive"
      />
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){window.dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${GA_ID}');
        `}
      </Script>
      <Script id="microsoft-clarity" strategy="afterInteractive">
        {`
          (function(c,l,a,r,i,t,y){
            c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
            t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;
            y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
          })(window, document, "clarity", "script", "${CLARITY_ID}");
        `}
      </Script>
    </>
  );
}
