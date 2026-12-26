import { chromium } from "playwright"

// Hosted Linux runners have no physical GPU. Use the existing Research
// preset and a smaller display buffer, keeping CSS viewports and the
// on-board camera resolutions independent of the runner's rendering speed.
export const software = process.env.EVOTERRA_SOFTWARE_RENDERING === "1"

export async function launchRoverBrowser(url: string, height: number, timeout: number) {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
    args: software ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--enable-unsafe-swiftshader"],
  })
  const context = await browser.newContext({
    viewport: { width: 1440, height },
    acceptDownloads: true,
    ...(software && {
      deviceScaleFactor: 0.5,
      storageState: {
        cookies: [],
        origins: [{ origin: new URL(url).origin, localStorage: [{ name: "quality", value: "Research" }] }],
      },
    }),
  })
  context.setDefaultTimeout(software ? 45000 : timeout)
  return { browser, context }
}
