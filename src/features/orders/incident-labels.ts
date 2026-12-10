export const incidentLabels = {
  unattended: "Pedido pagado sin aceptar",
  unrecorded_payment: "Cobro de Stripe pendiente en la comanda",
  refund_overdue: "Cancelación pendiente de reembolso",
} as const;

export const incidentActions = {
  unattended: "Abre la comanda y confirma si la cocina puede atenderla.",
  unrecorded_payment: "Comprueba el cobro y la referencia en Stripe Test. Reenvía el evento de Checkout y verifica la llegada a cocina. Si falta la asociación con la sesión, pide a soporte que la recupere antes del reenvío.",
  refund_overdue: "Comprueba el reembolso en Stripe Test antes de tramitarlo. La incidencia se cierra al confirmar la devolución total.",
} as const;
