import Link from "next/link";

export const metadata = { title: "Page not found · ProofGate" };

export default function NotFound() {
  return (
    <>
      <p className="kicker">404</p>
      <h1>This page isn’t here</h1>
      <p className="lead">The link may be outdated, or the page may have been moved.</p>
      <p><Link href="/">Back to home</Link> · <Link href="/explore">Explore campaigns</Link></p>
    </>
  );
}
