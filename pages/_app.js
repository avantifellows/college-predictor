import Head from "next/head";
import { useRouter } from "next/router";
import Layout from "../components/Layout";
import PortalSessionBootstrap from "../components/PortalSessionBootstrap";
import Analytics from "../components/Analytics";
import "../styles/globals.css";
import { useNavHistory } from "../utils/navHistory";
import { StudentDataProvider } from "../utils/studentData";

// One address per page for search engines: /predictor?exam=JEE and
// /predictor are the same page, so both point Google at /predictor
// instead of being listed as two results
const SITE = "https://futures.avantifellows.org";
const STAFF_PAGES = ["/dashboard", "/changelog"];

function MyApp({ Component, pageProps }) {
  useNavHistory();
  const path = useRouter().asPath.split(/[?#]/)[0];
  // the staff pages (dashboard, What's new): their own pages, without the
  // student site around them (no navbar, no portal session, no page-view
  // analytics)
  if (STAFF_PAGES.some((p) => path === p || path.startsWith(`${p}/`)))
    return <Component {...pageProps} />;
  return (
    <>
      <Head>
        <link rel="icon" href="/favicon.ico" />
        {/* a [slug] page knows its real path only in the browser */}
        {!path.includes("[") && (
          <link key="canonical" rel="canonical" href={SITE + path} />
        )}
      </Head>
      <Analytics />
      <PortalSessionBootstrap />
      <StudentDataProvider>
        <Layout>
          <Component {...pageProps} />
        </Layout>
      </StudentDataProvider>
    </>
  );
}

export default MyApp;
