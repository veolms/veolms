import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { useState } from "react";

import { Button } from "../../../components/Button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "../../../components/ui/drawer";
import { WhatsAppPreview, type WhatsAppPreviewProps } from "./WhatsAppPreview";

/** Below `xl`, where the preview has no column of its own. */
export function PreviewSheet(props: WhatsAppPreviewProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="quiet"
        className="xl:hidden"
        onClick={() => setOpen(true)}
      >
        <Eye size={16} />
        Preview
      </Button>
      <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Template preview</DrawerTitle>
          </DrawerHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,var(--app-inset-bottom))]">
            <WhatsAppPreview {...props} className="mx-auto" />
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
