import LandingClient from "@/components/LandingClient";

// The public front door. Unlike the gated TV portal (now at /watch), this
// landing page is reachable without a session — the edge proxy whitelists "/"
// as public and geo-exempt. It renders its own chrome (no portal Header /
// Footer) so it stays visually separate from both the portal and the admin
// area.
export default function LandingPage() {
  return <LandingClient />;
}
