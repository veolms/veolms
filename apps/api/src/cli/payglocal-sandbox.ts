/**
 * Tries PayGlocal's test system (UAT) with real test credentials, to prove
 * what its documentation leaves open (docs/payglocal.md). Test system only:
 * it has no way to reach the live one.
 *
 *   pnpm --filter @veolms/api payglocal:sandbox check
 *   pnpm --filter @veolms/api payglocal:sandbox start USD 1.00
 *   pnpm --filter @veolms/api payglocal:sandbox status <transaction id>
 *   pnpm --filter @veolms/api payglocal:sandbox refund <transaction id> USD 0.40
 *
 * Reads the credentials from `.payglocal-sandbox/` at the repository root (or
 * PAYGLOCAL_SANDBOX_DIR), which git ignores: `merchant-id.txt`, and the two
 * key files as PayGlocal names them (`<key id>_<merchant id>.pem`, and
 * PayGlocal's own `<key id>_glocal…`). Prints no key.
 */
/* eslint-disable no-console -- an operator CLI: the terminal is its output */
import fs from "node:fs";
import path from "node:path";
import {
  PayGlocalPaymentGateway,
  fromDecimalAmount,
  parsePayGlocalPrivateKey,
  parsePayGlocalPublicKey,
  type PayGlocalAccount,
} from "@veolms/services/payment";

const DIRECTORY =
  process.env["PAYGLOCAL_SANDBOX_DIR"] ??
  path.resolve(import.meta.dirname, "../../../../.payglocal-sandbox");
/** Fixed, so ids made in one run can be asked about in the next. */
const SANDBOX_REF = "5a4db0";

function readAccount(): PayGlocalAccount {
  const keys = fs
    .readdirSync(DIRECTORY)
    .filter((name) => name.includes("_"))
    .map((name) => ({
      keyId: name.split("_")[0]!,
      owner: path.parse(name).name.slice(name.indexOf("_") + 1),
      pem: fs.readFileSync(path.join(DIRECTORY, name), "utf8"),
    }));
  const privateKey = keys.find((key) => key.pem.includes("PRIVATE KEY"));
  const publicKey = keys.find((key) => !key.pem.includes("PRIVATE KEY"));
  if (!privateKey || !publicKey) {
    throw new Error(`Both key files are needed in ${DIRECTORY}`);
  }
  return {
    ref: SANDBOX_REF,
    mode: "test",
    apiBaseUrl: "https://example.com/v1",
    merchantId: fs
      .readFileSync(path.join(DIRECTORY, "merchant-id.txt"), "utf8")
      .trim(),
    publicKeyId: publicKey.keyId,
    publicKey: parsePayGlocalPublicKey(publicKey.pem),
    privateKeyId: privateKey.keyId,
    privateKey: parsePayGlocalPrivateKey(privateKey.pem),
    keyMerchantId: privateKey.owner,
  };
}

function readAmount(value: string | undefined, currency: string): number {
  const amount = fromDecimalAmount(value, currency);
  if (!amount) throw new Error("Give an amount, such as 1.00");
  return amount;
}

const [command, ...args] = process.argv.slice(2);
try {
  const account = readAccount();
  const gateway = new PayGlocalPaymentGateway({ active: account });
  if (command === "check") {
    console.log(await gateway.checkCredentials(account));
  } else if (command === "start") {
    const currency = (args[0] ?? "USD").toUpperCase();
    const made = await gateway.createOrder({
      orderId: crypto.randomUUID(),
      orderNumber: "SANDBOX",
      receipt: "SANDBOX",
      amount: readAmount(args[1] ?? "1.00", currency),
      currency,
      customer: {
        id: "sandbox",
        name: "Sandbox Buyer",
        email: "sandbox@example.com",
      },
    });
    console.log(
      `transaction ${made.gatewayOrderId}\nopen        ${made.checkoutUrl}`,
    );
  } else if (command === "status" && args[0]) {
    console.log(await gateway.getPayment(args[0]));
  } else if (command === "refund" && args[0] && args[1]) {
    const currency = args[1].toUpperCase();
    const amount = readAmount(args[2], currency);
    console.log(
      await gateway.refundPayment({
        gatewayPaymentId: args[0],
        amount,
        currency,
        // The same command again asks for the same refund again.
        idempotencyKey: `sandbox:${amount}`,
      }),
    );
  } else {
    console.log(
      "check | start <currency> <amount> | status <id> | refund <id> <currency> <amount>",
    );
    process.exitCode = 2;
  }
} catch (error) {
  const { message, statusCode } = error as Error & { statusCode?: number };
  console.error(statusCode ? `${statusCode}: ${message}` : message);
  process.exitCode = 1;
}
