import { getPlatformProxy } from "wrangler";
export async function withLocalDB(work) {
  const proxy = await getPlatformProxy({ remoteBindings: false });
  try {
    await work(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}
