export type ImportTarget = {
    filename: string;
    url?: string;
    contents?: File;
    handle?: FileSystemFileHandle;
    lodManifestPath?: string;
    lodPreviewLevel?: number;
    signal?: AbortSignal;
    onProgress?: (message: string) => void;
    animationFrame?: boolean;
};

export type LoadState = {
    state: 'loading' | 'ready' | 'error';
    progress?: string;
    error?: string;
    preview?: boolean;
    requestId?: string;
    level?: number;
    pointCount?: number;
    lodLevels?: number;
    lodEnvironment?: boolean;
};
