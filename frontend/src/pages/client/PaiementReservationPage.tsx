import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import PaymentProviderButtons from '../../components/payment/PaymentProviderButtons';
import { reservationDepositFcfa } from '../../constants/payments';
import { checkoutReservation, quotePromotion } from '../../services/checkoutApi';
import { api, apiErrorMessage } from '../../services/api';
import { subtotalLines, useCartStore } from '../../stores/cartStore';
import { cartLinesToSummary } from '../../utils/cartSummary';
import { formatPrice } from '../../utils/formatPrice';

const PaiementReservationPage = () => {
  const reserveLines = useCartStore((s) => s.reserveLines);
  const reservePromoCodeStore = useCartStore((s) => s.reservePromoCode);
  const reserveDiscountStore = useCartStore((s) => s.reserveDiscountFcfa);
  const reserveQuotedTotalStore = useCartStore((s) => s.reserveQuotedTotalFcfa);
  const reserveSub = subtotalLines(reserveLines);
  const [promoCode, setPromoCode] = useState(reservePromoCodeStore);
  const [discountFcfa, setDiscountFcfa] = useState(reserveDiscountStore);
  const [totalFcfa, setTotalFcfa] = useState(reserveQuotedTotalStore ?? reserveSub);
  const acompte = reservationDepositFcfa(totalFcfa);

  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [serverRef, setServerRef] = useState<string | null>(null);
  const [serverDeposit, setServerDeposit] = useState<number | null>(null);
  const [checkoutErr, setCheckoutErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const applyPromo = async () => {
    setCheckoutErr(null);
    try {
      const q = await quotePromotion({ code: promoCode, subtotalFcfa: reserveSub });
      setDiscountFcfa(q.discountFcfa);
      setTotalFcfa(q.totalFcfa);
    } catch (e) {
      setDiscountFcfa(0);
      setTotalFcfa(reserveSub);
      setCheckoutErr(apiErrorMessage(e, 'Code promo invalide ou expiré.'));
    }
  };

  const validatePhone = (value: string): boolean => {
    const digits = value.replace(/[\s\-().]/g, '');
    // Accepte +225XXXXXXXXXX (13 chars) ou 225XXXXXXXXXX (12) ou XXXXXXXXXX (10 chiffres)
    return /^(\+225|225)?[0-9]{10}$/.test(digits);
  };

  const handlePhoneChange = (value: string) => {
    setClientPhone(value);
    if (phoneError && validatePhone(value)) setPhoneError(null);
  };

  const handleConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setCheckoutErr(null);
    if (!validatePhone(clientPhone)) {
      setPhoneError('Numéro invalide — format attendu : +225 07 00 00 00 00');
      return;
    }
    setBusy(true);
    try {
      const res = await checkoutReservation({
        clientName: clientName.trim(),
        clientPhone: clientPhone.trim(),
        productsSummary: cartLinesToSummary(reserveLines),
        subtotalFcfa: reserveSub,
        promoCode: promoCode.trim() ? promoCode.trim() : undefined,
      });
      setServerRef(res.reference);
      setServerDeposit(res.depositFcfa);

      // Redirection automatique vers le paiement de l'acompte GeniusPay
      try {
        const successUrl = `${window.location.origin}/paiement/retour?status=success&ref=${encodeURIComponent(res.reference)}&flow=reservation`;
        const errorUrl = `${window.location.origin}/paiement/retour?status=error&ref=${encodeURIComponent(res.reference)}&flow=reservation`;
        const { data } = await api.post<{ checkoutUrl: string }>('/payments/geniuspay/checkout', {
          reference: res.reference,
          flow: 'reservation',
          amountFcfa: res.depositFcfa,
          customer: {
            name: clientName.trim(),
            phone: clientPhone.trim(),
          },
          successUrl,
          errorUrl,
        });
        if (data?.checkoutUrl) {
          window.location.href = data.checkoutUrl;
          return;
        }
      } catch {
        // En cas d'erreur de redirection directe, l'écran de paiement de secours reste affiché
      }
    } catch (e) {
      setCheckoutErr(apiErrorMessage(e, 'Impossible de créer la réservation. Vérifie que l’API est démarrée.'));
    } finally {
      setBusy(false);
    }
  };

  if (reserveLines.length === 0) {
    return (
      <main className="mx-auto max-w-lg px-4 py-10 text-center text-white">
        <h1
          className="mb-4 text-xl font-bold"
          style={{ fontFamily: "'Space Grotesk', sans-serif" }}
        >
          Acompte — Réservation
        </h1>
        <p className="mb-6 text-sm text-neutral-400">
          Ton panier «&nbsp;Réserver&nbsp;» est vide. Ajoute des articles depuis la fouille.
        </p>
        <Link
          to="/fouille"
          className="inline-block rounded-lg bg-reserve-purple px-6 py-3 text-sm font-bold text-white"
        >
          Retour à la fouille
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-lg px-4 py-8 text-white sm:py-10">
      <h1
        className="mb-2 text-center text-xl font-bold"
        style={{ fontFamily: "'Space Grotesk', sans-serif" }}
      >
        Acompte — Réservation
      </h1>
      <p className="mb-6 text-center text-sm leading-relaxed text-neutral-400">
        Enregistre d’abord la réservation sur le serveur, puis paie l’acompte avec la référence
        affichée.
      </p>

      <div className="mb-6 rounded-xl border border-white/10 bg-[#111] p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Récapitulatif réservations
        </p>
        <ul className="mb-3 max-h-40 space-y-2 overflow-y-auto text-sm text-neutral-300">
          {reserveLines.map((l) => (
            <li key={l.productId} className="flex justify-between gap-2">
              <span className="min-w-0 truncate">
                {l.code} ×{l.quantity}
              </span>
              <span className="shrink-0">{formatPrice(l.prix * l.quantity)}</span>
            </li>
          ))}
        </ul>
        <div className="border-t border-white/10 pt-3">
          <div className="flex items-center gap-2">
            <input
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              className="h-10 flex-1 rounded-lg border border-white/10 bg-black px-3 text-sm text-white"
              placeholder="Code promo (optionnel)"
            />
            <button
              type="button"
              onClick={() => void applyPromo()}
              className="h-10 rounded-lg border border-white/15 px-4 text-sm font-semibold text-neutral-300 hover:bg-white/5 hover:text-white"
            >
              Appliquer
            </button>
          </div>
          <div className="mt-2 flex justify-between text-sm text-neutral-400">
            <span>Sous-total</span>
            <span className="font-semibold text-white">{formatPrice(reserveSub)}</span>
          </div>
          {discountFcfa > 0 && (
            <div className="mt-1 flex justify-between text-sm text-neutral-400">
              <span>Remise</span>
              <span className="font-semibold text-white">- {formatPrice(discountFcfa)}</span>
            </div>
          )}
          <div className="mt-1 flex justify-between text-sm text-neutral-400">
            <span>Total après remise</span>
            <span className="font-semibold text-white">{formatPrice(totalFcfa)}</span>
          </div>
          <div className="mt-2 flex justify-between text-base font-bold text-reserve-purple">
            <span>Acompte à payer ({Math.round(0.3 * 100)}%)</span>
            <span>{formatPrice(acompte)}</span>
          </div>
        </div>
      </div>

      {!serverRef ? (
        <form onSubmit={handleConfirm} className="mb-6 space-y-4 rounded-xl border border-white/10 bg-[#111] p-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-neutral-400">Nom</label>
            <input
              required
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-black px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-neutral-400">Téléphone</label>
            <input
              required
              value={clientPhone}
              onChange={(e) => handlePhoneChange(e.target.value)}
              onBlur={() => {
                if (clientPhone && !validatePhone(clientPhone))
                  setPhoneError('Numéro invalide — format attendu : +225 07 00 00 00 00');
              }}
              className={`w-full rounded-lg border px-3 py-2 text-sm text-white bg-black ${phoneError ? 'border-red-500' : 'border-white/10'}`}
              placeholder="+225 07 00 00 00 00"
              inputMode="tel"
            />
            {phoneError && <p className="mt-1 text-xs text-red-400">{phoneError}</p>}
          </div>
          {checkoutErr && <p className="text-xs text-red-400">{checkoutErr}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-reserve-purple py-3 text-sm font-bold text-white hover:brightness-110 disabled:opacity-50"
          >
            {busy ? 'Redirection vers GeniusPay…' : 'Verser l’acompte et réserver (Wave / Orange Money)'}
          </button>
        </form>
      ) : (
        <PaymentProviderButtons
          amountFcfa={serverDeposit ?? acompte}
          flow="reservation"
          reference={serverRef}
        />
      )}

      <div className="mt-8 text-center">
        <Link
          to="/fouille"
          className="text-sm font-semibold text-tiktok-cyan underline-offset-2 hover:underline"
        >
          Retour à la fouille
        </Link>
      </div>
    </main>
  );
};

export default PaiementReservationPage;
