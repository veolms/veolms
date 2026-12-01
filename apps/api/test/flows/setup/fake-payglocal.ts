import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Stands in for PayGlocal's API over real HTTP. It holds the other halves of
 * a real pair of keys: every request must be encrypted to its public key and
 * signed with the merchant's private one, and is checked here with
 * `node:crypto` (not with the library the gateway is written with), so a
 * request sealed wrongly is refused as PayGlocal would refuse it.
 *
 * A test plays the buyer with `settle` (the state the transaction ends in)
 * and the trouble with `failNext` and `answerWith`.
 */

interface FakeTransaction {
  txnId: string;
  gid: string;
  state: string;
  amount: string;
  currency: string;
  callbackUrl: string;
  payload: Record<string, unknown>;
}

interface FakeRefund {
  txnId: string;
  gid: string;
  of: string;
  type: string;
  amount: string;
  currency: string;
}

export interface FakePayGlocalRequest {
  method: string;
  path: string;
  payload: Record<string, unknown> | null;
}

function rsaPair() {
  return crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function fromBase64Url(part: string | undefined): Buffer {
  return Buffer.from(part ?? "", "base64url");
}

function parseJson(value: Buffer): Record<string, unknown> {
  return JSON.parse(value.toString("utf8")) as Record<string, unknown>;
}

/** Decrypts a compact RSA-OAEP-256 / A128CBC-HS256 JWE. */
function openJwe(token: string, privateKeyPem: string) {
  const [header, encryptedKey, iv, ciphertext, tag] = token.split(".");
  const key = crypto.privateDecrypt(
    {
      key: privateKeyPem,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    fromBase64Url(encryptedKey),
  );
  const macKey = key.subarray(0, 16);
  const aad = Buffer.from(header ?? "", "ascii");
  const aadLength = Buffer.alloc(8);
  aadLength.writeBigUInt64BE(BigInt(aad.length * 8));
  const mac = crypto
    .createHmac("sha256", macKey)
    .update(aad)
    .update(fromBase64Url(iv))
    .update(fromBase64Url(ciphertext))
    .update(aadLength)
    .digest()
    .subarray(0, 16);
  if (!crypto.timingSafeEqual(mac, fromBase64Url(tag))) {
    throw new Error("The JWE's tag does not match");
  }
  const decipher = crypto.createDecipheriv(
    "aes-128-cbc",
    key.subarray(16),
    fromBase64Url(iv),
  );
  return {
    header: parseJson(fromBase64Url(header)),
    payload: parseJson(
      Buffer.concat([
        decipher.update(fromBase64Url(ciphertext)),
        decipher.final(),
      ]),
    ),
  };
}

export class FakePayGlocal {
  readonly merchantId: string;
  readonly publicKeyId = "kId-flow-public";
  readonly privateKeyId = "kId-flow-private";
  /** In a portfolio account: the merchant the key belongs to. */
  keyMerchantId: string | undefined;
  readonly #gateway = rsaPair();
  readonly #merchant = rsaPair();
  readonly #transactions = new Map<string, FakeTransaction>();
  readonly #refunds = new Map<string, FakeRefund>();
  readonly requests: FakePayGlocalRequest[] = [];
  #server: http.Server | null = null;
  #failures: Array<{
    match: RegExp;
    status: number;
    body?: unknown;
    /** It is done all the same: only the answer is lost. */
    done?: boolean;
  }> = [];
  #next = 0;

  constructor(merchantId = "flowmerchant") {
    this.merchantId = merchantId;
  }

  /** What an admin copies from PayGlocal into the settings screen. */
  get credentials() {
    return {
      merchantId: this.merchantId,
      publicKeyId: this.publicKeyId,
      publicKey: this.#gateway.publicKey,
      privateKeyId: this.privateKeyId,
      privateKey: this.#merchant.privateKey,
    };
  }

  get refunds(): readonly FakeRefund[] {
    return [...this.#refunds.values()];
  }

  async start(port = 0): Promise<string> {
    this.#server = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const { status, body } = this.#answer(
          request,
          Buffer.concat(chunks).toString("utf8"),
        );
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) =>
      this.#server!.listen(port, "127.0.0.1", resolve),
    );
    // Does not keep a finished test process alive.
    this.#server.unref();
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      if (!this.#server) return resolve();
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }

  /** By our transaction id, or by PayGlocal's own (gid). */
  transaction(txnId: string): FakeTransaction {
    const transaction =
      this.#transactions.get(txnId) ??
      [...this.#transactions.values()].find((one) => one.gid === txnId);
    if (!transaction) throw new Error(`No PayGlocal transaction ${txnId}`);
    return transaction;
  }

  /** The buyer's payment ends: SENT_FOR_CAPTURE is the money taken. */
  settle(
    txnId: string,
    state = "SENT_FOR_CAPTURE",
    changes: Partial<Pick<FakeTransaction, "amount" | "currency">> = {},
  ): void {
    Object.assign(this.transaction(txnId), { state, ...changes });
  }

  /** What a webhook of PayGlocal's says about a transaction. */
  webhookBody(txnId: string): Record<string, string> {
    const transaction = this.transaction(txnId);
    return {
      country: "UNITED KINGDOM",
      amount: transaction.amount,
      gid: transaction.gid,
      merchantId: this.merchantId,
      merchantTxnId: txnId,
      paymentMethod: "CARD",
      currency: transaction.currency,
      cardBrand: "VISA",
      status: transaction.state,
    };
  }

  /** The next request whose path matches is answered with an error. */
  failNext(match: RegExp, status = 503, body?: unknown): void {
    this.#failures.push({ match, status, body });
  }

  /** The next request whose path matches is done, and its answer lost. */
  loseNextAnswer(match: RegExp): void {
    this.#failures.push({ match, status: 503, done: true });
  }

  countRequests(match: RegExp): number {
    return this.requests.filter((request) =>
      match.test(`${request.method} ${request.path}`),
    ).length;
  }

  #refused(status: number, reasonCode: string, message: string) {
    return {
      status,
      body: {
        gid: `gl_error${++this.#next}`,
        status: "REQUEST_ERROR",
        message,
        reasonCode,
        data: null,
        errors: { displayMessage: message },
      },
    };
  }

  /** Whether the request was signed with the merchant's key, for this content. */
  #signed(request: http.IncomingMessage, content: string): boolean {
    const token = request.headers["x-gl-token-external"];
    if (typeof token !== "string") return false;
    const [header, payload, signature] = token.split(".");
    const valid = crypto.verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      this.#merchant.publicKey,
      fromBase64Url(signature),
    );
    if (!valid) return false;
    const claims = parseJson(fromBase64Url(payload));
    const protectedHeader = parseJson(fromBase64Url(header));
    return (
      protectedHeader["alg"] === "RS256" &&
      protectedHeader["kid"] === this.privateKeyId &&
      protectedHeader["x-gl-merchantId"] === this.merchantId &&
      protectedHeader["issued-by"] === this.merchantId &&
      protectedHeader["x-gl-kid-mid"] === this.keyMerchantId &&
      claims["digestAlgorithm"] === "SHA-256" &&
      claims["digest"] ===
        crypto.createHash("sha256").update(content).digest("base64") &&
      typeof claims["iat"] === "string" &&
      Math.abs(Date.now() - Number(claims["iat"])) < Number(claims["exp"])
    );
  }

  #answer(
    request: http.IncomingMessage,
    raw: string,
  ): { status: number; body: unknown } {
    const method = request.method ?? "GET";
    const path = request.url ?? "";
    let payload: Record<string, unknown> | null = null;
    const authentic = this.#signed(request, method === "GET" ? path : raw);
    if (authentic && method === "POST") {
      try {
        const opened = openJwe(raw, this.#gateway.privateKey);
        if (
          opened.header["kid"] === this.publicKeyId &&
          opened.header["issued-by"] === this.merchantId
        ) {
          payload = opened.payload;
        }
      } catch {
        payload = null;
      }
    }
    this.requests.push({ method, path, payload });

    const failure = this.#failures.find(({ match }) =>
      match.test(`${method} ${path}`),
    );
    if (failure) {
      this.#failures = this.#failures.filter((one) => one !== failure);
      if (failure.done) this.#answer(request, raw);
      return failure.body === undefined
        ? this.#refused(failure.status, "GL-500-000", "Temporarily unavailable")
        : { status: failure.status, body: failure.body };
    }
    if (!authentic || (method === "POST" && !payload)) {
      return this.#refused(
        401,
        "GL-400-001",
        "Authentication failed, please contact support",
      );
    }
    if (method === "POST" && path === "/gl/v1/payments/initiate/paycollect") {
      return this.#initiate(payload!);
    }
    const refund = /^\/gl\/v1\/payments\/([^/]+)\/refund$/u.exec(path);
    if (method === "POST" && refund) return this.#refund(refund[1]!, payload!);
    const status = /^\/gl\/v1\/payments\/([^/]+)\/status$/u.exec(path);
    if (method === "GET" && status) return this.#status(status[1]!);
    return this.#refused(404, "GL-404-000", "Not found");
  }

  #initiate(payload: Record<string, unknown>) {
    const txnId = String(payload["merchantTxnId"]);
    const paymentData = payload["paymentData"] as Record<string, unknown>;
    if (
      !/^[A-Za-z0-9]{4,50}$/u.test(txnId) ||
      this.#transactions.has(txnId) ||
      !/^\d+(\.\d{1,4})?$/u.test(String(paymentData["totalAmount"]))
    ) {
      return this.#refused(400, "GL-400-002", "Invalid request");
    }
    const gid = `gl_o-flow${++this.#next}x`;
    this.#transactions.set(txnId, {
      txnId,
      gid,
      state: "INPROGRESS",
      amount: String(paymentData["totalAmount"]),
      currency: String(paymentData["txnCurrency"]),
      callbackUrl: String(payload["merchantCallbackURL"]),
      payload,
    });
    return {
      status: 200,
      body: {
        gid,
        status: "INPROGRESS",
        message: "Transaction Created Successfully",
        reasonCode: "200",
        data: {
          redirectUrl: `https://api.uat.pygcl.com/gl/payflow-ui/?x-gl-token=${gid}`,
          statusUrl: `https://api.uat.pygcl.com/gl/v1/payments/${gid}/status?x-gl-token=${gid}`,
          merchantTxnId: txnId,
        },
        errors: null,
      },
    };
  }

  #status(id: string) {
    const refund = this.#refunds.get(id);
    if (refund) {
      return {
        status: 200,
        body: {
          gid: refund.gid,
          status: "SENT_FOR_REFUND",
          data: {
            merchantTxnId: refund.txnId,
            refundCurrency: refund.currency,
            refundAmount: refund.amount,
          },
        },
      };
    }
    const transaction = [...this.#transactions.values()].find(
      (one) => one.txnId === id || one.gid === id,
    );
    if (!transaction) {
      // As PayGlocal's test system answers.
      return this.#refused(420, "GL-400-001", "Transaction not found");
    }
    return {
      status: 200,
      body: {
        // A new one for every question, as PayGlocal's.
        gid: `gl_question${++this.#next}`,
        status: transaction.state,
        message: `Transaction is ${transaction.state.toLowerCase()}`,
        reasonCode: "GL-201-001",
        data: {
          gid: transaction.gid,
          "payment-method": "CARD",
          Amount: transaction.amount,
          txnCurrency: transaction.currency,
          Currency: "INR",
          merchantTxnId: transaction.txnId,
          CardBrand: "VISA",
          Country: "CANADA",
          status: transaction.state,
        },
        errors: null,
      },
    };
  }

  #refund(gid: string, payload: Record<string, unknown>) {
    const transaction = [...this.#transactions.values()].find(
      (one) => one.gid === gid,
    );
    const refundTxnId = String(payload["merchantTxnId"]);
    if (!transaction || transaction.state !== "SENT_FOR_CAPTURE") {
      return this.#refused(400, "GL-400-003", "Transaction cannot be refunded");
    }
    if (this.#refunds.has(refundTxnId)) {
      return this.#refused(400, "GL-400-004", "Duplicate merchantTxnId");
    }
    const partial = payload["paymentData"] as
      { totalAmount?: string } | undefined;
    const amount =
      payload["refundType"] === "F"
        ? transaction.amount
        : String(partial?.totalAmount);
    this.#refunds.set(refundTxnId, {
      txnId: refundTxnId,
      gid: `gl_refund${++this.#next}`,
      of: transaction.txnId,
      type: String(payload["refundType"]),
      amount,
      currency: transaction.currency,
    });
    return {
      status: 200,
      body: {
        gid: this.#refunds.get(refundTxnId)!.gid,
        status: "SENT_FOR_REFUND",
        data: {
          merchantTxnId: refundTxnId,
          refundCurrency: transaction.currency,
          refundAmount: amount,
        },
        errors: null,
      },
    };
  }
}
