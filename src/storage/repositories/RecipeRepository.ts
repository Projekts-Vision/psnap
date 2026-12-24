import { captureRecipeSchema, type CaptureRecipe } from '@/domain/recipes';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import { getDatabase, type PSnapDatabase } from '@/storage/database';

export class RecipeRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async getRecipe(id: string): Promise<CaptureRecipe | undefined> {
    return this.db.recipes.get(id);
  }

  async listRecipes(): Promise<CaptureRecipe[]> {
    return this.db.recipes.orderBy('name').toArray();
  }

  async saveRecipe(recipe: CaptureRecipe): Promise<CaptureRecipe> {
    const validated = assertValid(captureRecipeSchema, recipe, PSNAP_ERROR_CODES.RECIPE_INVALID);
    await this.db.recipes.put({
      ...validated,
      capture: { ...validated.capture },
      pageAdjustments: {
        ...validated.pageAdjustments,
        hiddenSelectors: [...validated.pageAdjustments.hiddenSelectors],
      },
      composition: { ...validated.composition },
      export: { ...validated.export },
    });
    return validated;
  }

  async deleteRecipe(id: string): Promise<boolean> {
    const existing = await this.db.recipes.get(id);
    if (!existing) return false;
    await this.db.recipes.delete(id);
    return true;
  }

  async replaceAll(recipes: readonly CaptureRecipe[]): Promise<number> {
    const validated = recipes.map((recipe) =>
      assertValid(captureRecipeSchema, recipe, PSNAP_ERROR_CODES.RECIPE_INVALID),
    );
    await this.db.transaction('rw', this.db.recipes, async () => {
      await this.db.recipes.clear();
      if (validated.length > 0) {
        await this.db.recipes.bulkPut(validated);
      }
    });
    return validated.length;
  }

  async requireRecipe(id: string): Promise<CaptureRecipe> {
    const recipe = await this.getRecipe(id);
    if (!recipe) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.NOT_FOUND,
        message: `Recipe "${id}" not found.`,
        recoverable: false,
      });
    }
    return recipe;
  }
}
