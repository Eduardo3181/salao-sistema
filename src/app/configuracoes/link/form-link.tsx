"use client";

import { useActionState, useState } from "react";
import { Botao, Mensagem } from "@/components/ui";
import { PASSOS_GRADE, type ConfigLink } from "@/lib/link-online";
import { salvarLink } from "./acoes";

const campo =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200";
const cartao = "space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200";

function Opcao({ nome, titulo, ajuda, marcado }: { nome: string; titulo: string; ajuda: string; marcado: boolean }) {
  return (
    <label className="flex items-start gap-3">
      <input type="checkbox" name={nome} defaultChecked={marcado} className="mt-1 h-5 w-5 shrink-0 accent-blue-600" />
      <span>
        <span className="block text-sm font-medium text-slate-900">{titulo}</span>
        <span className="block text-xs text-slate-500">{ajuda}</span>
      </span>
    </label>
  );
}

export default function FormLink({
  config,
  primeiraVez,
  logoUrl,
  inicioEndereco,
}: {
  config: ConfigLink;
  primeiraVez: boolean;
  logoUrl: string | null;
  inicioEndereco: string;
}) {
  const [estado, acao, carregando] = useActionState(salvarLink, undefined);
  const [slug, setSlug] = useState(config.slug);
  const [copiado, setCopiado] = useState(false);
  const endereco = inicioEndereco + slug;

  return (
    // A chave faz o formulário renascer com os valores salvos (senão, depois de salvar,
    // ele voltava aos valores antigos e um segundo "Salvar" desfazia a mudança).
    <form key={JSON.stringify(config)} action={acao} className="space-y-5">
      {estado?.erro && <Mensagem tipo="erro">{estado.erro}</Mensagem>}
      {estado?.ok && <Mensagem tipo="aviso">{estado.ok}</Mensagem>}

      <section className={cartao}>
        <Opcao
          nome="ativo"
          titulo="Link ligado"
          ajuda="Desligado, a página mostra que o agendamento online está fechado. Começa desligado."
          marcado={config.ativo}
        />
        <label className="block">
          <span className="text-sm font-medium text-slate-900">Endereço</span>
          <div className="mt-1 flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-200">
            <span className="shrink-0 bg-slate-50 px-3 py-2 text-sm text-slate-500">…/agendar/</span>
            <input
              name="slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"))}
              maxLength={60}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 px-2 py-2 text-base text-slate-900 outline-none"
            />
          </div>
          <span className="mt-1 block text-xs text-slate-500">
            Letras minúsculas, números e hífen. Se trocar, o endereço antigo continua levando ao salão por 90 dias.
          </span>
        </label>
        {!primeiraVez && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 break-all text-slate-700">{endereco}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(endereco).then(() => {
                  setCopiado(true);
                  setTimeout(() => setCopiado(false), 2000);
                });
              }}
              className="rounded-lg px-3 py-1.5 text-sm font-semibold text-blue-600 ring-1 ring-blue-200 hover:bg-blue-50"
            >
              {copiado ? "Copiado" : "Copiar"}
            </button>
          </div>
        )}
      </section>

      <section className={cartao}>
        <h2 className="font-semibold text-slate-900">Quando a cliente pede um horário</h2>
        <fieldset className="space-y-3">
          <legend className="sr-only">Como o pedido entra na agenda</legend>
          {(
            [
              ["agendado", "Entra direto na agenda", "O horário já fica marcado. Ninguém do salão precisa fazer nada."],
              ["aguardando", "Entra aguardando confirmação", "O horário fica reservado e aparece na agenda como \"aguardando\". O salão confere e aceita (pode avisar a cliente pelo WhatsApp)."],
            ] as const
          ).map(([valor, titulo, ajuda]) => (
            <label key={valor} className="flex items-start gap-3">
              <input type="radio" name="pedido_entra" value={valor} defaultChecked={config.pedido_entra === valor} className="mt-1 h-5 w-5 shrink-0 accent-blue-600" />
              <span>
                <span className="block text-sm font-medium text-slate-900">{titulo}</span>
                <span className="block text-xs text-slate-500">{ajuda}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-xs text-slate-500">A cliente confirma com nome e celular. Há limites contra pedidos em excesso e o salão pode cancelar um pedido estranho.</p>
      </section>

      <section className={cartao}>
        <h2 className="font-semibold text-slate-900">Logomarca</h2>
        {logoUrl && (
          <div className="flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl} alt="Logomarca atual" className="h-16 w-16 rounded-lg object-contain ring-1 ring-slate-200" />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="tirar_logo" className="h-4 w-4 accent-blue-600" /> Tirar a logomarca
            </label>
          </div>
        )}
        <label className="block">
          <span className="text-sm text-slate-700">{logoUrl ? "Trocar por outra imagem" : "Escolher imagem"}</span>
          <input type="file" name="logo" accept="image/png,image/jpeg,image/webp" className="mt-1 block w-full text-sm text-slate-700" />
          <span className="mt-1 block text-xs text-slate-500">PNG, JPG ou WEBP, até 1 MB. Aparece no topo da página de agendamento.</span>
        </label>
      </section>

      <section className={cartao}>
        <h2 className="font-semibold text-slate-900">Horários oferecidos</h2>
        <label className="block">
          <span className="text-sm text-slate-700">Mostrar horários de quanto em quanto tempo</span>
          <select name="passo_grade_min" defaultValue={config.passo_grade_min} className={`${campo} mt-1`}>
            {PASSOS_GRADE.map((p) => (
              <option key={p.valor} value={p.valor}>
                {p.rotulo}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-slate-500">
            Só muda as opções de início (ex.: de 30 em 30: 9:00, 9:30, 10:00). A duração vem de cada serviço.
          </span>
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-sm text-slate-700">Antecedência mínima (horas)</span>
            <input name="antecedencia_min_h" type="number" min={0} max={168} defaultValue={config.antecedencia_min_h} className={`${campo} mt-1`} />
          </label>
          <label className="block">
            <span className="text-sm text-slate-700">Até quantos dias à frente</span>
            <input name="janela_max_dias" type="number" min={1} max={365} defaultValue={config.janela_max_dias} className={`${campo} mt-1`} />
          </label>
          <label className="block">
            <span className="text-sm text-slate-700">Cliente desmarca até (horas antes)</span>
            <input name="cancelamento_min_h" type="number" min={0} max={168} defaultValue={config.cancelamento_min_h} className={`${campo} mt-1`} />
          </label>
        </div>
        <p className="text-xs text-slate-500">
          Exemplo: antecedência 2 horas, 60 dias e desmarcar até 24 horas antes. Depois do prazo, a cliente precisa falar com o salão.
        </p>
      </section>

      <section className={cartao}>
        <h2 className="font-semibold text-slate-900">Como os serviços aparecem</h2>
        <Opcao nome="mostrar_preco" titulo="Mostrar o preço dos serviços" ajuda="Desligado, a cliente vê só o nome e o tempo." marcado={config.mostrar_preco} />
        <Opcao nome="agrupar_categoria" titulo="Separar os serviços por categoria" ajuda="Ex.: Cabelo, Unhas, Estética." marcado={config.agrupar_categoria} />
      </section>

      <Botao type="submit" carregando={carregando}>
        {carregando ? "Salvando..." : "Salvar"}
      </Botao>
      <p className="text-xs text-slate-500">Toda mudança aqui fica anotada no registro de atividades.</p>
    </form>
  );
}
