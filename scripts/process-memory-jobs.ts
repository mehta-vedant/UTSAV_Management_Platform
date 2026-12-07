import { processMemoryIngestionBatch } from "@/modules/memory/ingestion.service";

processMemoryIngestionBatch(Number(process.env.MEMORY_WORKER_BATCH_SIZE || 10))
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => { console.error("Memory worker failed."); console.error(error instanceof Error ? error.message : error); process.exitCode = 1; })
    .finally(async () => { const { prisma } = await import("@/lib/prisma"); await prisma.$disconnect(); });
