import type { Metadata } from "next";
import Link from "next/link";
import { Fingerprint, LayoutDashboard, Users, ClipboardList } from "lucide-react";
import LiveAttendanceRefresh from "@/components/LiveAttendanceRefresh";
import "./globals.css";

export const metadata: Metadata = { title: "PulseMark | Fingerprint attendance", description: "A local-first attendance foundation." };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><LiveAttendanceRefresh /><div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark"><Fingerprint size={20} /></div><div><strong>PulseMark</strong><span>Attendance OS</span></div></div>
      <nav><Link href="/"><LayoutDashboard size={18} /> Overview</Link><Link href="/people"><Users size={18} /> People</Link><Link href="/attendance"><ClipboardList size={18} /> Attendance</Link></nav>
      <div className="sidebar-note"><div className="status-dot" /> System online<br /><span>Ready for attendance tracking.</span></div>
    </aside><main className="main-content">{children}</main>
  </div></body></html>;
}
