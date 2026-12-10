import AppFrame from "@/components/app-frame";

export default function PrivateLayout({ children }: { children: React.ReactNode }) {
  return <AppFrame>{children}</AppFrame>;
}
