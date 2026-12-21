import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
	testDir: './test',
	fullyParallel: true,
	reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
	use: {
		baseURL: 'http://127.0.0.1:8085',
		viewport: { width: 800, height: 600 },
	},
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 800, height: 600 } } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 800, height: 600 } } },
	],
	webServer: {
		command: 'node test/server.js',
		url: 'http://127.0.0.1:8085/fixtures/basic.html',
		reuseExistingServer: !process.env.CI,
	},
})
