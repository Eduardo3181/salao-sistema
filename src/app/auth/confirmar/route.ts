import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { destinoSeguro } from "@/lib/destino";
import { criarClienteSupabase } from "@/lib/supabase/server";

/** Destino dos links enviados por e-mail (confirmar conta, criar senha nova). */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const tipo = searchParams.get("type") as EmailOtpType | null;

  const supabase = await criarClienteSupabase();

  let ok = false;
  if (code) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && tipo) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type: tipo })).error;
  }

  const destino = destinoSeguro(searchParams.get("next"));
  if (!ok) return NextResponse.redirect(new URL(destino === "/redefinir-senha" ? "/entrar?erro=link-senha" : "/entrar?erro=link", origin));
  return NextResponse.redirect(new URL(destino, origin));
}
