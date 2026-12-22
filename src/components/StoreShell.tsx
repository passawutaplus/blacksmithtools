import { StoreChrome } from "@/components/StoreChrome";
import { getStorefrontBrandsAndCategories, getStorefrontSettings } from "@/lib/db";

export async function StoreShell({ children }: { children: React.ReactNode }) {
  const settings = await getStorefrontSettings();
  const { brands, categories } = await getStorefrontBrandsAndCategories();

  return (
    <StoreChrome settings={settings} brands={brands} categories={categories}>
      {children}
    </StoreChrome>
  );
}
