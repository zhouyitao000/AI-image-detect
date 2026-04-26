import type { Metadata } from "next";
import { Suspense } from "react";

import AuthModal from "@/components/auth-modal";
import { AuthProvider } from "@/contexts/auth-context";
import "./globals.css";

export const metadata: Metadata = {
  title: "AI Image Detect",
  description: "Upload, paste, or link an image and review its AI-generation likelihood.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
          {children}
          <Suspense fallback={null}>
            <AuthModal />
          </Suspense>
        </AuthProvider>
      </body>
    </html>
  );
}
