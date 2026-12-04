import { listPaymentMethods } from "@/features/payment-methods/actions";
import { PaymentMethodsManager } from "@/features/payment-methods/components/payment-methods-manager";

export default async function PaymentMethodsPage() {
  const methods = await listPaymentMethods();
  return <PaymentMethodsManager methods={methods} />;
}
