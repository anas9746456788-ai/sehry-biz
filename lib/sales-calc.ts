import { Prisma } from "@prisma/client";

const Decimal = Prisma.Decimal.clone({ precision: 50, rounding: Prisma.Decimal.ROUND_HALF_UP });
export const salesCardTypes = ["MADA", "VISA", "MASTERCARD", "AMEX", "OTHER"] as const;
export type SalesCardType = typeof salesCardTypes[number];

export type SalesAmounts = {
  cash: string;
  cards: Record<SalesCardType, { amount: string; ratePct: string; vatPct: string }>;
  channels?: { channelId: string; amount: string; commissionPct: string }[];
};

export function calculateChannelLine(grossValue: string, commissionPctValue: string) {
  const gross = amount(grossValue), rate = percent(commissionPctValue, 2);
  const commission = gross.times(rate).div(100).toDecimalPlaces(2);
  return { gross: gross.toFixed(2), commissionPct: rate.toFixed(2), commission: commission.toFixed(2), netReceivable: gross.minus(commission).toFixed(2) };
}

function amount(value: string) {
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(value)) throw new Error("INVALID_SALES_AMOUNT");
  return new Decimal(value);
}

function percent(value: string, places: number) {
  if (!new RegExp(`^\\d{1,3}(?:\\.\\d{1,${places}})?$`).test(value)) throw new Error("INVALID_SALES_RATE");
  const result = new Decimal(value);
  if (result.greaterThan(100)) throw new Error("INVALID_SALES_RATE");
  return result;
}

export function calculateSales(input: SalesAmounts) {
  const cash = amount(input.cash);
  let cardGross = new Decimal(0), totalMdrFee = new Decimal(0), mdrInputVat = new Decimal(0);
  const cards = salesCardTypes.map((type) => {
    const item = input.cards[type];
    const gross = amount(item.amount);
    const rate = percent(item.ratePct, 3), vatRate = percent(item.vatPct, 2);
    const fee = gross.times(rate).div(100).toDecimalPlaces(2);
    const vat = fee.times(vatRate).div(100).toDecimalPlaces(2);
    cardGross = cardGross.plus(gross);
    totalMdrFee = totalMdrFee.plus(fee);
    mdrInputVat = mdrInputVat.plus(vat);
    return { type, gross: gross.toFixed(2), ratePct: rate.toFixed(3), vatPct: vatRate.toFixed(2),
      fee: fee.toFixed(2), vat: vat.toFixed(2), netSettlement: gross.minus(fee).minus(vat).toFixed(2) };
  });
  const channels = (input.channels ?? []).map((item) => ({ channelId: item.channelId, ...calculateChannelLine(item.amount, item.commissionPct) }));
  const channelGross = channels.reduce((sum, item) => sum.plus(item.gross), new Decimal(0));
  const channelCommission = channels.reduce((sum, item) => sum.plus(item.commission), new Decimal(0));
  const totalGross = cash.plus(cardGross).plus(channelGross);
  const outputVat = totalGross.times(15).div(115).toDecimalPlaces(2);
  return {
    cash: cash.toFixed(2), cardGross: cardGross.toFixed(2), totalGross: totalGross.toFixed(2),
    netSales: totalGross.minus(outputVat).toFixed(2), outputVat: outputVat.toFixed(2),
    totalMdrFee: totalMdrFee.toFixed(2), mdrInputVat: mdrInputVat.toFixed(2),
    totalMdrDeduction: totalMdrFee.plus(mdrInputVat).toFixed(2),
    netSettlement: cardGross.minus(totalMdrFee).minus(mdrInputVat).toFixed(2), cards,
    channelGross: channelGross.toFixed(2), channelCommission: channelCommission.toFixed(2),
    channelNetReceivable: channelGross.minus(channelCommission).toFixed(2), channels,
  };
}
