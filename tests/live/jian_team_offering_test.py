"""Live read-only acceptance checks for the approved Jian Team offering.
Run: python3 tests/live/jian_team_offering_test.py
Requires an active lovable auth-session administrator session.
"""
import asyncio
import unittest
from playwright.async_api import async_playwright
from lovable_playwright_defaults import signed_in_context

async def read_offering():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await signed_in_context(browser)
        page = await context.new_page()
        await page.goto('http://localhost:8080/company/analysts', wait_until='networkidle')
        if await page.get_by_role('heading', name='分析師管理', exact=True).count() != 1:
            raise RuntimeError('An administrator session is required')
        result = await page.evaluate("""async () => {
            const {supabase} = await import('/src/integrations/supabase/client.ts');
            const {data:expert,error:e} = await supabase.from('experts').select('id,asset_class,currency,status,role').eq('slug','jian-team').single();
            if(e)throw new Error(e.message);
            const {data:plans,error:p} = await supabase.from('expert_plans').select('price_monthly,price_yearly,is_active,review_status').eq('expert_id',expert.id);
            if(p)throw new Error(p.message);
            return {expert,plans};
        }""")
        await browser.close()
        return result

class JianTeamOffering(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.offering = asyncio.run(read_offering())

    def test_monthly_price(self):
        self.assertEqual(len(self.offering['plans']), 1)
        self.assertEqual(self.offering['plans'][0]['price_monthly'], 1980)

    def test_yearly_price(self):
        self.assertEqual(self.offering['plans'][0]['price_yearly'], 19800)

    def test_us_stock_journal(self):
        self.assertEqual(self.offering['expert']['asset_class'], 'us_stock')
        self.assertEqual(self.offering['expert']['currency'], 'USD')
        self.assertEqual(self.offering['expert']['role'], 'mentor')

    def test_offering_is_public(self):
        self.assertEqual(self.offering['expert']['status'], 'active')
        self.assertTrue(self.offering['plans'][0]['is_active'])
        self.assertEqual(self.offering['plans'][0]['review_status'], 'approved')

if __name__ == '__main__':
    unittest.main(verbosity=2)
