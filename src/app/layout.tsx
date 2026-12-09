import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nokia FBUS Workbench",
  description:
    "Connect a vintage Nokia handset over a DAU-9P cable, wake it with an FBUS 0x55 preamble, and manage logos, ringtones, phonebook, SMS and service data.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
