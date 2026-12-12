export default function LinkNaoEncontrado() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4">
      <div className="max-w-sm rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
        <h1 className="text-lg font-semibold text-slate-900">Endereço não encontrado</h1>
        <p className="mt-2 text-sm text-slate-600">Confira se o link está completo ou peça ao salão o endereço certo para agendar.</p>
      </div>
    </main>
  );
}
