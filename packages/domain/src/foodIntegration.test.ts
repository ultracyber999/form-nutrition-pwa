import {describe,expect,it} from 'vitest';
import {israeliNationalContract,normalizeOpenFoodFactsProduct,openFoodFactsProductUrl,usdaSearchUrl} from './foodIntegration';
describe('food data integration contracts',()=>{
 it('validates GTIN before constructing Open Food Facts requests',()=>{expect(openFoodFactsProductUrl('7290000000000')).toContain('/product/7290000000000');expect(()=>openFoodFactsProductUrl('abc')).toThrow('invalid_gtin');});
 it('requires USDA credentials and Israeli license/endpoint verification',()=>{expect(()=>usdaSearchUrl('chicken',false)).toThrow('usda_api_key_required');expect(israeliNationalContract().status).toContain('contract-only');});
 it('normalizes Open Food Facts as provenance-preserving unconfirmed candidates',()=>{const row=normalizeOpenFoodFactsProduct({status:1,product:{product_name:'x',brands:'b',code:'12345678',nutriments:{'energy-kcal_100g':100,proteins_100g:10}}},'2026-01-01T00:00:00Z');expect(row).toMatchObject({requiresConfirmation:true,gtin:'12345678',nutrientsPer100g:{kcal:100,proteinG:10},provenance:{source:'open-food-facts'}});});
});
