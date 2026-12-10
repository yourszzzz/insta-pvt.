import LoginForm from "@/components/login-form";

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string; next?: string; access?: string }>;
}) {
  return <LoginForm searchParams={searchParams} />;
}
