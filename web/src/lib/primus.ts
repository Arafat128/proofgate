/**
 * Browser-side Primus flow (official zktls-js-sdk, production mode — appSecret is NOT here):
 *   init(appId, "", {platform}) → startAttestation(signedRequestStr) → verifyAttestation
 * The signed request comes from our server, which chose the template/conditions/recipient.
 * Requires the Primus browser extension; startAttestation opens the exchange login in a tab.
 */
export async function runAttestation(appId: string, signedRequest: string) {
  const { PrimusZKTLS } = await import("@primuslabs/zktls-js-sdk");
  const sdk = new PrimusZKTLS();
  const ua = navigator.userAgent.toLowerCase();
  const platform = ua.includes("android") ? "android" : ua.includes("iphone") ? "ios" : "pc";
  await sdk.init(appId, "", { platform });
  const attestation = await sdk.startAttestation(signedRequest);
  const sdkVerified = await sdk.verifyAttestation(attestation);
  return { attestation, sdkVerified };
}
