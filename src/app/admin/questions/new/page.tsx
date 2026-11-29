import { QuestionBatchImport } from "@/components/admin/question-batch-import";
import { AdminNavigation } from "@/components/admin/admin-navigation";
import { PaperPanel, ProductPage, ProductSection } from "@/components/product-page";
import { requireStaff } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Upload question set · Administration" };

export default async function AdminQuestionSetUploadPage() {
  const { supabase } = await requireStaff(["content_editor", "admin"], "/admin/questions/new");
  if (!supabase) {
    return <ProductPage eyebrow="Staff workspace" title="Set upload unavailable" description="Connect the database and sign in with a content editor or administrator account."><ProductSection title="Setup required"><PaperPanel><p>Apply the latest authoring migrations to upload question sets.</p></PaperPanel></ProductSection></ProductPage>;
  }
  return (
    <ProductPage eyebrow="Staff workspace · content" title="Upload a question set" description="Upload the paper’s structured questions and keep sections, parts, images and source files together from the start." className="product-page--admin" navigation={<AdminNavigation activePath="/admin/questions/new" />}>
      <ProductSection title="Set details and files" className="product-section--tint">
        <PaperPanel className="data-panel question-set-upload-panel">
          <QuestionBatchImport />
        </PaperPanel>
      </ProductSection>
    </ProductPage>
  );
}
