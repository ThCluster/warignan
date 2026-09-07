import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Copy, Download, Filter, RefreshCw, X } from 'lucide-react';
import PageHeader from '../../components/vendeuse/PageHeader';
import type { OrderStep } from '../../types/domain';
import { useCouriers } from '../../hooks/useCouriers';
import { useOrderCourierMutation } from '../../hooks/useOrderCourier';
import { useOrdersList, type StaffOrderRow } from '../../hooks/useOrders';
import { useDebounce } from '../../hooks/useDebounce';
import { api, apiErrorMessage } from '../../services/api';
import { formatPrice } from '../../utils/formatPrice';
import { downloadOrdersCsv } from '../../utils/ordersCsvExport';
import { OrderItemsList } from '../../components/orders/OrderItemsList';

const steps: OrderStep[] = ['preparation', 'emballage', 'expediee', 'livree'];

const stepLabel: Record<OrderStep, string> = {
  preparation: 'Préparation',
  emballage: 'Emballage',
  expediee: 'Expédiée',
  livree: 'Livrée',
};

const VendeuseCommandesPage = () => {
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQ = searchParams.get('q')?.trim() || '';
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!searchParams.has('q')) return;
    setQ(searchParams.get('q') ?? '');
  }, [searchParams]);
  const [stepFilter, setStepFilter] = useState<OrderStep | ''>('');
  const [city, setCity] = useState('');
  const [fromISO, setFromISO] = useState('');
  const [toISO, setToISO] = useState('');
  const [minTotal, setMinTotal] = useState('');
  const [maxTotal, setMaxTotal] = useState('');
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [editPhone, setEditPhone] = useState<string>('@@closed');
  const [savingPhone, setSavingPhone] = useState(false);
  const [courierByOrder, setCourierByOrder] = useState<Record<string, string>>({});
  const [reconciling, setReconciling] = useState(false);

  const handleReconcile = async () => {
    setReconciling(true);
    try {
      const { data } = await api.post<{
        from: string;
        to: string;
        scanned: number;
        createdOrExisting: number;
        updatedIntents: number;
        skipped: number;
      }>('/payments/geniuspay/reconcile', { days: 3 });
      await qc.invalidateQueries({ queryKey: ['orders'] });
      await refetch();
      window.alert(
        `Réconciliation GeniusPay terminée :\n` +
        `• Période : ${data.from} → ${data.to}\n` +
        `• Paiements scannés : ${data.scanned}\n` +
        `• Événements créés/existants : ${data.createdOrExisting}\n` +
        `• PaymentIntents mis à jour : ${data.updatedIntents}\n` +
        `• Ignorés (sans référence) : ${data.skipped}`
      );
    } catch (e) {
      window.alert(apiErrorMessage(e, 'Réconciliation impossible.'));
    } finally {
      setReconciling(false);
    }
  };

  const debouncedQ = useDebounce(q, 300);

  const params = useMemo(
    () => ({
      q: debouncedQ.trim() || undefined,
      step: stepFilter || undefined,
      city: city.trim() || undefined,
      fromISO: fromISO || undefined,
      toISO: toISO || undefined,
      minTotalFcfa: minTotal.trim() ? Number(minTotal) : undefined,
      maxTotalFcfa: maxTotal.trim() ? Number(maxTotal) : undefined,
    }),
    [debouncedQ, stepFilter, city, fromISO, toISO, minTotal, maxTotal]
  );

  const { data: orders = [], isPending, error, refetch, isFetching } = useOrdersList(params);
  const { data: couriers = [] } = useCouriers();
  const courierM = useOrderCourierMutation();

  useEffect(() => {
    if (!drawerId) return;
    setEditPhone('@@closed'); // ferme le formulaire quand on change de commande
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerId]);

  useEffect(() => {
    const map: Record<string, string> = {};
    (orders as StaffOrderRow[]).forEach((o) => {
      map[o.id] = o.courierId ?? '';
    });
    setCourierByOrder(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders.length]);

  const patchStep = useMutation({
    mutationFn: async ({ id, step }: { id: string; step: OrderStep }) => {
      await api.patch(`/orders/${id}/step`, { step });
    },
    onMutate: async ({ id, step }) => {
      await qc.cancelQueries({ queryKey: ['orders'] });
      qc.setQueriesData(
        { queryKey: ['orders'] },
        (old: StaffOrderRow[] | undefined) =>
          old?.map((o) => (o.id === id ? { ...o, step } : o))
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['orders'] }),
  });

  const bulkStep = useMutation({
    mutationFn: async ({ ids, step }: { ids: string[]; step: OrderStep }) => {
      await api.post('/orders/bulk-step', { ids, step });
    },
    onSuccess: () => {
      setSelected({});
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });

  const setStep = (id: string, step: OrderStep) => patchStep.mutate({ id, step });

  const advance = (id: string, current: OrderStep) => {
    const i = steps.indexOf(current);
    if (i < steps.length - 1) patchStep.mutate({ id, step: steps[i + 1] });
  };

  const asStep = (s: string): OrderStep =>
    steps.includes(s as OrderStep) ? (s as OrderStep) : 'preparation';

  const orderFullyPaid = (o: StaffOrderRow) => o.paymentStatus === 'full';

  const selectableStepsFor = (o: StaffOrderRow): OrderStep[] =>
    orderFullyPaid(o)
      ? steps
      : asStep(o.step) === 'preparation'
        ? ['preparation']
        : ['preparation', asStep(o.step)];

  const canAdvanceOrder = (o: StaffOrderRow) =>
    asStep(o.step) !== 'livree' && orderFullyPaid(o);

  const selectedIds = Object.entries(selected)
    .filter(([, v]) => v)
    .map(([id]) => id);

  const selectedRows = useMemo(
    () =>
      selectedIds
        .map((id) => (orders as StaffOrderRow[]).find((x) => x.id === id))
        .filter((x): x is StaffOrderRow => Boolean(x)),
    [selectedIds, orders]
  );
  const bulkBlockShipment = selectedRows.some((o) => !orderFullyPaid(o));

  const openDrawer = (id: string) => setDrawerId(id);
  const drawerOrder = (orders as StaffOrderRow[]).find((o) => o.id === drawerId) ?? null;
  const courierNameFor = (id: string | null | undefined) =>
    couriers.find((c) => c.id === id)?.displayName ?? null;

  const copy = async (txt: string) => {
    try {
      await navigator.clipboard.writeText(txt);
    } catch {
      window.prompt('Copie :', txt);
    }
  };

  const clearFilters = () => {
    setQ('');
    setStepFilter('');
    setCity('');
    setFromISO('');
    setToISO('');
    setMinTotal('');
    setMaxTotal('');
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('q');
        return next;
      },
      { replace: true }
    );
    void refetch();
  };

  const handleFilterSubmit = (e: FormEvent) => {
    e.preventDefault();
    void refetch();
  };

  return (
    <div className="max-w-6xl">
      <PageHeader
        title="Commandes"
        description="Les paiements Wave / Orange Money / manuels sont cumulés par référence. Emballage et expédition ne sont possibles qu’une fois le total commande entièrement encaissé."
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={reconciling || isFetching}
              onClick={() => void handleReconcile()}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-neutral-300 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
              title="Récupère les paiements GeniusPay récents et valide les commandes correspondantes."
            >
              <RefreshCw className={`h-4 w-4 ${reconciling ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden />
              {reconciling ? 'Réconciliation…' : 'Réconcilier GeniusPay'}
            </button>
            <button
              type="button"
              disabled={isFetching}
              onClick={() => void refetch()}
              className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-neutral-300 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isFetching ? 'Actualisation…' : 'Actualiser'}
            </button>
          </div>
        }
      />

      {urlQ && (
        <p className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-[#111] px-3 py-2 text-sm text-neutral-400">
          <span>
            Recherche : <span className="font-mono text-tiktok-cyan">{urlQ}</span>
          </span>
          <Link to="/vendeuse/commandes" className="text-tiktok-pink underline-offset-2 hover:underline">
            Tout afficher
          </Link>
        </p>
      )}

      {error && (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          Impossible de charger les commandes. Vérifie que l’API tourne ({String(error)}).
        </p>
      )}

      {isPending && (
        <div className="mb-4 space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse rounded-xl border border-white/10 bg-[#111] p-5">
              <div className="mb-3 h-4 w-40 rounded bg-white/5" />
              <div className="mb-2 h-6 w-56 rounded bg-white/5" />
              <div className="h-3 w-24 rounded bg-white/5" />
            </div>
          ))}
        </div>
      )}

      {patchStep.isError && (
        <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {apiErrorMessage(patchStep.error, 'Changement d’étape refusé par le serveur.')}
        </p>
      )}

      <form
        onSubmit={handleFilterSubmit}
        className="mb-6 rounded-xl border border-white/10 bg-[#111] p-4"
      >
        <div className="mb-3 flex items-center justify-between">
          <p className="flex items-center gap-2 text-sm font-semibold text-white">
            <Filter className="h-4 w-4 text-tiktok-cyan" strokeWidth={2} aria-hidden />
            Filtres
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-xs text-neutral-400 hover:bg-white/5 hover:text-white"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            Réinitialiser
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white lg:col-span-2"
            placeholder="Recherche (ref, nom, ville, contenu)…"
          />
          <select
            value={stepFilter}
            onChange={(e) => setStepFilter(e.target.value as OrderStep | '')}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
          >
            <option value="">Toutes étapes</option>
            {steps.map((s) => (
              <option key={s} value={s}>
                {stepLabel[s]}
              </option>
            ))}
          </select>
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
            placeholder="Ville"
          />
          <input
            value={fromISO}
            onChange={(e) => setFromISO(e.target.value)}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
            placeholder="Du (YYYY-MM-DD)"
          />
          <input
            value={toISO}
            onChange={(e) => setToISO(e.target.value)}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
            placeholder="Au (YYYY-MM-DD)"
          />
          <input
            value={minTotal}
            onChange={(e) => setMinTotal(e.target.value)}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
            placeholder="Min total"
          />
          <input
            value={maxTotal}
            onChange={(e) => setMaxTotal(e.target.value)}
            className="h-10 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
            placeholder="Max total"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="rounded-lg bg-tiktok-pink px-4 py-2 text-sm font-semibold text-white hover:brightness-110"
            >
              Appliquer
            </button>
            <button
              type="button"
              disabled={(orders as StaffOrderRow[]).length === 0}
              onClick={() => {
                const stamp = new Date().toISOString().slice(0, 10);
                downloadOrdersCsv(orders as StaffOrderRow[], `commandes-${stamp}`);
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-neutral-300 hover:bg-white/10 disabled:opacity-40"
            >
              <Download className="h-4 w-4" strokeWidth={2} aria-hidden />
              Exporter CSV
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-neutral-500">
              {selectedIds.length} sélectionnée(s)
            </span>
            <button
              type="button"
              disabled={selectedIds.length === 0 || bulkStep.isPending || bulkBlockShipment}
              title={
                bulkBlockShipment
                  ? 'Sélection : au moins une commande sans paiement intégral'
                  : undefined
              }
              onClick={() => bulkStep.mutate({ ids: selectedIds, step: 'emballage' })}
              className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-neutral-300 hover:bg-white/5 hover:text-white disabled:opacity-40"
            >
              Passer en emballage
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0 || bulkStep.isPending || bulkBlockShipment}
              title={
                bulkBlockShipment
                  ? 'Sélection : au moins une commande sans paiement intégral'
                  : undefined
              }
              onClick={() => bulkStep.mutate({ ids: selectedIds, step: 'expediee' })}
              className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-neutral-300 hover:bg-white/5 hover:text-white disabled:opacity-40"
            >
              Passer en expédiée
            </button>
          </div>
        </div>
        {bulkStep.error && (
          <p className="mt-2 text-xs text-red-400">
            {apiErrorMessage(bulkStep.error, 'Impossible de modifier en lot.')}
          </p>
        )}
      </form>

      <div className="space-y-6">
        {(orders as StaffOrderRow[]).map((o) => {
          const step = asStep(o.step);
          const courierName = o.courierName ?? courierNameFor(o.courierId) ?? null;
          return (
            <article
              key={o.id}
              className="rounded-xl border border-white/10 bg-[#111] p-5 sm:p-6"
            >
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="font-mono text-sm text-tiktok-cyan">{o.reference}</p>
                  <p className="text-lg font-bold text-white">{o.clientName}</p>
                  {o.clientPhone && (
                    <p className="text-xs">
                      <a
                        href={`tel:${o.clientPhone}`}
                        className="font-mono text-tiktok-cyan underline-offset-2 hover:underline"
                      >
                        📞 {o.clientPhone}
                      </a>
                    </p>
                  )}
                  <p className="text-sm text-neutral-500">{o.city}</p>
                  <p className="mt-1 text-xs text-neutral-400">
                    Livreur :{' '}
                    <span className={courierName ? 'font-semibold text-tiktok-cyan' : 'text-neutral-600'}>
                      {courierName ?? 'non assigné'}
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xl font-bold text-tiktok-pink">{formatPrice(o.totalFcfa)}</p>
                  <div className="mt-1 space-y-1">
                    {o.paymentStatus === 'full' && (
                      <span className="inline-block rounded-full bg-status-green/20 px-2 py-0.5 text-[10px] font-bold uppercase text-status-green">
                        Total encaissé
                      </span>
                    )}
                    {o.paymentStatus === 'partial' && (
                      <span className="inline-block rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                        Paiement partiel
                      </span>
                    )}
                    {o.paymentStatus === 'unpaid' && (
                      <span className="inline-block rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase text-neutral-500">
                        Aucun paiement confirmé
                      </span>
                    )}
                    <p className="text-xs text-neutral-400">
                      Encaissé :{' '}
                      <span className="font-semibold text-white">{formatPrice(o.paidFcfaConfirmed)}</span>
                      {' — '}Reste :{' '}
                      <span className="font-semibold text-tiktok-pink">{formatPrice(o.balanceDueFcfa)}</span>
                    </p>
                    <p className="text-[11px] text-neutral-600">
                      {o.paymentStatus !== 'full'
                        ? 'Emballage / expédition bloqués sans solde complet.'
                        : o.paidAt
                          ? `Solde atteint le ${new Date(o.paidAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`
                          : 'Solde complet — logistique débloquée.'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mb-4">
                <OrderItemsList items={o.items} summary={o.itemsSummary} variant="cards" />
              </div>

              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
                <label className="flex items-center gap-2 text-sm text-neutral-300">
                  <input
                    type="checkbox"
                    checked={Boolean(selected[o.id])}
                    onChange={(e) => setSelected((s) => ({ ...s, [o.id]: e.target.checked }))}
                    className="h-4 w-4 accent-tiktok-pink"
                  />
                  Sélectionner
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copy(o.reference)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-neutral-300 hover:bg-white/5 hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                    Copier ref
                  </button>
                  <button
                    type="button"
                    onClick={() => openDrawer(o.id)}
                    className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
                  >
                    Détail
                  </button>
                </div>
              </div>

              <div className="mb-4 flex flex-wrap gap-2">
                {steps.map((s, idx) => {
                  const active = steps.indexOf(step) >= idx;
                  return (
                    <div key={s} className="flex items-center gap-2">
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                          active
                            ? 'bg-tiktok-pink text-white'
                            : 'border border-white/20 text-neutral-600'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className={active ? 'text-white' : 'text-neutral-600'}>
                        {stepLabel[s]}
                      </span>
                      {idx < steps.length - 1 && (
                        <span className="mx-1 text-neutral-600">→</span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
                <label className="flex items-center gap-2 text-sm text-neutral-400">
                  <span>Livreur :</span>
                  <select
                    value={courierByOrder[o.id] ?? ''}
                    disabled={courierM.isPending}
                    onChange={(e) => setCourierByOrder((s) => ({ ...s, [o.id]: e.target.value }))}
                    className="rounded-lg border border-white/15 bg-[#0a0a0a] px-3 py-2 text-sm text-white focus:border-tiktok-pink/50 focus:outline-none"
                  >
                    <option value="">—</option>
                    {couriers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={courierM.isPending}
                  onClick={() => {
                    const courierId = (courierByOrder[o.id] ?? '').trim();
                    const selectedCourier = couriers.find((c) => c.id === courierId) ?? null;
                    courierM.mutate({
                      id: o.id,
                      courierId: courierId ? courierId : null,
                      courierName: selectedCourier?.displayName ?? null,
                    });
                  }}
                  className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-neutral-300 hover:bg-white/10 disabled:opacity-50"
                >
                  Assigner
                </button>
                <label className="flex items-center gap-2 text-sm text-neutral-400">
                  <span>Étape :</span>
                  <select
                    value={step}
                    disabled={patchStep.isPending}
                    onChange={(e) => setStep(o.id, e.target.value as OrderStep)}
                    className="rounded-lg border border-white/15 bg-[#0a0a0a] px-3 py-2 text-sm text-white focus:border-tiktok-pink/50 focus:outline-none"
                  >
                    {selectableStepsFor(o).map((s) => (
                      <option key={s} value={s}>
                        {stepLabel[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => advance(o.id, step)}
                  disabled={!canAdvanceOrder(o) || patchStep.isPending}
                  title={
                    !canAdvanceOrder(o)
                      ? 'Paiement intégral requis avant emballage / expédition'
                      : undefined
                  }
                  className="rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Étape suivante
                </button>
                <button
                  type="button"
                  disabled={isFetching}
                  onClick={() => void refetch()}
                  className="rounded-lg border border-white/15 px-4 py-2 text-sm text-neutral-400 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isFetching ? 'Actualisation…' : 'Actualiser'}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {drawerOrder && (
        <div
          role="presentation"
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-4 sm:items-center"
          onClick={() => setDrawerId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#0b0b0b] p-5 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-sm text-tiktok-cyan">{drawerOrder.reference}</p>
                <p className="text-lg font-bold">{drawerOrder.clientName}</p>
                {/* Numéro de téléphone + édition inline */}
                <div className="mt-1 flex items-center gap-2">
                  {drawerOrder.clientPhone ? (
                    <a
                      href={`tel:${drawerOrder.clientPhone}`}
                      className="font-mono text-xs text-tiktok-cyan underline-offset-2 hover:underline"
                    >
                      📞 {drawerOrder.clientPhone}
                    </a>
                  ) : (
                    <span className="text-xs text-neutral-600">Aucun numéro</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditPhone(drawerOrder.clientPhone ?? '')}
                    className="rounded px-1.5 py-0.5 text-[10px] text-neutral-500 ring-1 ring-white/10 hover:ring-tiktok-cyan/50 hover:text-tiktok-cyan"
                  >
                    ✏️
                  </button>
                </div>
                {/* Formulaire d'édition du numéro */}
                {editPhone !== null && editPhone !== undefined && editPhone !== '@@closed' && (
                  <form
                    className="mt-2 flex items-center gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setSavingPhone(true);
                      try {
                        await api.patch(`/orders/${drawerOrder.id}/phone`, { clientPhone: editPhone.trim() || null });
                        qc.invalidateQueries({ queryKey: ['orders'] });
                        setEditPhone('@@closed');
                      } finally {
                        setSavingPhone(false);
                      }
                    }}
                  >
                    <input
                      type="tel"
                      value={editPhone === '@@closed' ? '' : editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="+225 07 00 00 00 00"
                      className="h-8 w-40 rounded border border-white/15 bg-black px-2 text-xs text-white focus:border-tiktok-cyan/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingPhone}
                      className="h-8 rounded bg-tiktok-cyan px-3 text-xs font-bold text-black disabled:opacity-50"
                    >
                      {savingPhone ? '…' : 'Sauver'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditPhone('@@closed')}
                      className="h-8 rounded px-2 text-xs text-neutral-500 hover:text-white"
                    >
                      Annuler
                    </button>
                  </form>
                )}
                <p className="mt-1 text-sm text-neutral-500">{drawerOrder.city}</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerId(null)}
                className="rounded-lg p-2 text-neutral-400 hover:bg-white/10 hover:text-white"
                aria-label="Fermer"
              >
                <X className="h-5 w-5" strokeWidth={2} aria-hidden />
              </button>
            </div>
            <div className="mb-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-neutral-400">
                Articles commandés
              </p>
              <OrderItemsList
                items={drawerOrder.items}
                summary={drawerOrder.itemsSummary}
                variant="drawer"
              />
            </div>
            <div className="mb-4 grid gap-2 rounded-xl border border-white/10 bg-[#111] p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-neutral-500">Total</span>
                <span className="font-semibold text-white">{formatPrice(drawerOrder.totalFcfa)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Encaissé (confirmé)</span>
                <span className="font-semibold text-tiktok-cyan">
                  {formatPrice(drawerOrder.paidFcfaConfirmed)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Reste dû</span>
                <span className="font-semibold text-tiktok-pink">{formatPrice(drawerOrder.balanceDueFcfa)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Étape</span>
                <span className="font-semibold text-white">{stepLabel[asStep(drawerOrder.step)]}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Créée</span>
                <span className="font-semibold text-white">
                  {new Date(drawerOrder.createdAt).toLocaleString('fr-FR')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Livreur</span>
                <span className="font-semibold text-white">
                  {drawerOrder.courierName ??
                    courierNameFor(drawerOrder.courierId) ??
                    'non assigné'}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copy(drawerOrder.reference)}
                className="inline-flex items-center gap-2 rounded-lg bg-tiktok-pink px-4 py-2 text-sm font-semibold text-white hover:brightness-110"
              >
                <Copy className="h-4 w-4" strokeWidth={2} aria-hidden />
                Copier la référence
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelected((s) => ({ ...s, [drawerOrder.id]: true }));
                  setDrawerId(null);
                }}
                className="rounded-lg border border-white/15 px-4 py-2 text-sm text-neutral-200 hover:bg-white/5"
              >
                Ajouter à la sélection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VendeuseCommandesPage;
