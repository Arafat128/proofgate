import type { ReactNode } from "react";

export const metadata = {
  title: "Organizer tools · ProofGate",
  robots: { index: false, follow: false },
};

export default function DebugLayout({ children }: { children: ReactNode }) {
  return children;
}
