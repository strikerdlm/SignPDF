

class PDFSignOMatic {
    constructor() {
        this.pdfFile = null;
        this.signatureFiles = []; // Array to store multiple signature files
        this.loadVersion = 0;
        this.renderVersion = 0;
        this.viewport = null;
        this.pdfJsDoc = null;
        this.currentPage = 0;
        this.placedSignatures = {}; // Object to store placed signatures by page
        this.previewSignature = { file: null, position: { x: 100, y: 100 }, size: 150, opacity: 1 };
        this.activeSignatureIndex = 0; // Track which signature is being placed
        
        // Configure PDF.js worker
        if (typeof pdfjsLib !== 'undefined') {
            pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
        }
        
        this.initEventListeners();
    }

    initEventListeners() {
        for (const type of ['pdf', 'signature']) {
            const area = document.getElementById(type + 'Upload');
            const input = document.getElementById(type + 'Input');
            area.addEventListener('click', () => input.click());
            area.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    input.click();
                }
            });
            area.addEventListener('dragover', this.handleDragOver.bind(this));
            area.addEventListener('dragleave', () => area.classList.remove('dragover'));
            area.addEventListener('drop', event => this.handleDrop(event, type));
            input.addEventListener('change', () => {
                const files = Array.from(input.files);
                input.value = '';
                if (type === 'pdf') this.handlePDFUpload(files[0]);
                else this.handleMultipleSignatureUpload(files);
            });
        }

        // Controls
        document.getElementById('pageSelect').addEventListener('change', this.handlePageChange.bind(this));
        document.getElementById('signatureSize').addEventListener('input', this.handleSizeChange.bind(this));
        document.getElementById('signatureOpacity').addEventListener('input', this.handleOpacityChange.bind(this));

        // Action Buttons
        document.getElementById('downloadBtn').addEventListener('click', this.downloadSignedPDF.bind(this));
        document.getElementById('resetBtn').addEventListener('click', this.reset.bind(this));
        document.getElementById('clearAllBtn').addEventListener('click', this.clearAllSignatures.bind(this));

        // Signature positioning
        const canvas = document.getElementById('pdfCanvas');
        canvas.addEventListener('mousemove', event => this.moveToPointer(event));
        canvas.addEventListener('click', event => {
            if (this.moveToPointer(event)) this.placeSignature();
        });
        canvas.addEventListener('keydown', event => {
            if (!this.previewSignature.file || !this.viewport) return;
            const step = event.shiftKey ? 10 : 1;
            const { x, y } = this.previewSignature.position;
            switch (event.key) {
                case 'ArrowLeft': this.setPosition(x - step, y); break;
                case 'ArrowRight': this.setPosition(x + step, y); break;
                case 'ArrowUp': this.setPosition(x, y - step); break;
                case 'ArrowDown': this.setPosition(x, y + step); break;
                case 'Enter': this.placeSignature(); break;
                default: return;
            }
            event.preventDefault();
        });
    }

    handleDragOver(e) {
        e.preventDefault();
        e.currentTarget.classList.add('dragover');
    }

    handleDrop(e, type) {
        e.preventDefault();
        e.currentTarget.classList.remove('dragover');
        
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            if (type === 'pdf') {
                const file = files[0];
                if (file.type === 'application/pdf') {
                    this.handlePDFUpload(file);
                } else {
                    this.showError('Please upload a valid PDF file.');
                }
            } else if (type === 'signature') {
                const imageFiles = Array.from(files).filter(file => file.type.startsWith('image/'));
                if (imageFiles.length > 0) {
                    this.handleMultipleSignatureUpload(imageFiles);
                } else {
                    this.showError('Please upload valid image files.');
                }
            }
        }
    }

    async handlePDFUpload(file) {
        if (!file) return;
        
        const version = ++this.loadVersion;
        this.showLoading('pdfUpload');
        try {
            const bytes = await file.arrayBuffer();
            await PDFLib.PDFDocument.load(bytes);
            const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
            if (version !== this.loadVersion) {
                doc.destroy();
                return;
            }
            this.pdfJsDoc?.destroy();
            this.pdfJsDoc = doc;
            this.pdfFile = file;
            this.currentPage = 0;
            this.clearAllSignatures();
            this.markUploaded('pdfUpload', '📄 PDF Loaded!');
            this.populatePageSelect();
            this.checkIfReadyToPreview();
            await this.renderPDF();
        } catch (error) {
            if (version !== this.loadVersion) return;
            console.error('Error loading PDF:', error);
            this.showError('Failed to load PDF. Please try a different file.');
            if (this.pdfFile) this.markUploaded('pdfUpload', '📄 Previous PDF retained');
            else this.resetUploadArea('pdfUpload');
        }
    }

    resetUploadArea(elementId) {
        const element = document.getElementById(elementId);
        element.classList.remove('uploaded');
        const content = element.querySelector('.upload-content');
        
        if (elementId === 'pdfUpload') {
            content.innerHTML = `
                <div class="upload-icon">📄</div>
                <h3>Upload PDF Document</h3>
                <p>Drop your PDF here or click to browse</p>
            `;
        } else {
            content.innerHTML = `
                <div class="upload-icon">✍️</div>
                <h3>Upload Signature Image</h3>
                <p>Drop your PNG signature here or click to browse</p>
            `;
        }
    }

    async handleMultipleSignatureUpload(files) {
        if (!files || files.length === 0) return;
        
        try {
            this.showLoading('signatureUpload');
            
            const fileArray = Array.from(files).filter(file => ['image/png', 'image/jpeg'].includes(file.type));
            if (!fileArray.length) {
                this.resetUploadArea('signatureUpload');
                this.showError('Choose a PNG or JPEG image.');
                return;
            }
            
            for (const file of fileArray) {
                if (file.type.startsWith('image/')) {
                    const signatureId = `sig_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
                    this.signatureFiles.push({
                        id: signatureId,
                        file: file,
                        name: file.name
                    });
                }
            }
            
            this.updateSignatureLibrary();
            this.markUploaded('signatureUpload', `✍️ Added ${fileArray.length} signature(s)!`);
            this.checkIfReadyToPreview();
            
        } catch (error) {
            console.error('Error loading signatures:', error);
            this.showError('Failed to load signature images.');
            this.resetUploadArea('signatureUpload');
        }
    }
    
    loadImage(img, file) {
        const url = URL.createObjectURL(file);
        img.onload = img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
    }

    updateSignatureLibrary() {
        const signaturesList = document.getElementById('signaturesList');
        const signaturesGrid = document.getElementById('signaturesGrid');
        
        if (this.signatureFiles.length === 0) {
            signaturesList.style.display = 'none';
            return;
        }
        
        signaturesList.style.display = 'block';
        signaturesGrid.innerHTML = '';
        
        this.signatureFiles.forEach((signature, index) => {
            const signatureItem = document.createElement('div');
            signatureItem.className = 'signature-item';
            signatureItem.dataset.signatureId = signature.id;
            
            const img = document.createElement('img');
            this.loadImage(img, signature.file);
            img.alt = signature.name;
            
            const name = document.createElement('div');
            name.className = 'signature-name';
            name.textContent = signature.name.length > 15 ? signature.name.substring(0, 15) + '...' : signature.name;
            
            const removeBtn = document.createElement('button');
            removeBtn.className = 'remove-btn';
            removeBtn.setAttribute('aria-label', 'Remove ' + signature.name);
            removeBtn.innerHTML = '×';
            removeBtn.onclick = (e) => {
                e.stopPropagation();
                this.removeSignatureFromLibrary(signature.id);
            };
            
            const select = document.createElement('button');
            select.className = 'select-image';
            select.setAttribute('aria-label', 'Place ' + signature.name);
            select.append(img, name);
            select.onclick = () => {
                this.selectSignatureForPlacement(signature, index);
                if (this.viewport) document.getElementById('pdfCanvas').focus();
            };
            signatureItem.append(select, removeBtn);

            signaturesGrid.appendChild(signatureItem);
        });
    }
    
    selectSignatureForPlacement(signature, index) {
        // Remove active class from all signature items
        document.querySelectorAll('.signature-item').forEach(item => {
            item.classList.remove('active');
        });
        
        // Add active class to selected item
        const selectedItem = document.querySelector(`[data-signature-id="${signature.id}"]`);
        if (selectedItem) {
            selectedItem.classList.add('active');
        }
        
        // Set preview signature
        this.previewSignature.file = signature.file;
        this.activeSignatureIndex = index;
        
        // Show preview
        this.showSignaturePreview();
    }
    
    removeSignatureFromLibrary(signatureId) {
        this.signatureFiles = this.signatureFiles.filter(sig => sig.id !== signatureId);
        this.updateSignatureLibrary();
        
        // Clear preview if this signature was selected
        if (this.previewSignature.file) {
            const activeSignature = this.signatureFiles.find(sig => sig.file === this.previewSignature.file);
            if (!activeSignature) {
                this.previewSignature.file = null;
                this.hideSignaturePreview();
            }
        }
        
        this.checkIfReadyToPreview();
    }

    showLoading(elementId) {
        const element = document.getElementById(elementId);
        const content = element.querySelector('.upload-content');
        content.innerHTML = '<div class="loading"></div><p>Loading...</p>';
    }

    markUploaded(elementId, message) {
        const element = document.getElementById(elementId);
        element.classList.add('uploaded');
        const content = element.querySelector('.upload-content');
        content.innerHTML = `<div class="upload-icon">✅</div><h3>${message}</h3>`;
    }

    populatePageSelect() {
        const pageSelect = document.getElementById('pageSelect');
        pageSelect.innerHTML = '';
        
        const pageCount = this.pdfJsDoc.numPages;
        for (let i = 0; i < pageCount; i++) {
            const option = document.createElement('option');
            option.value = i;
            option.textContent = `Page ${i + 1}`;
            pageSelect.appendChild(option);
        }
    }

    async renderPDF() {
        if (!this.pdfJsDoc) return;
        
        const version = ++this.renderVersion;
        const canvas = document.getElementById('pdfCanvas');
        this.viewport = null;
        canvas.style.visibility = 'hidden';
        this.hideSignaturePreview();
        document.getElementById('placedSignatures').replaceChildren();
        const container = canvas.closest('.pdf-container');
        container.setAttribute('aria-busy', 'true');
        try {
            const page = await this.pdfJsDoc.getPage(this.currentPage + 1);
            if (version !== this.renderVersion) return;
            const { width, height } = page.getViewport({ scale: 1 });
            const scale = Math.min(900 / width, 700 / height, 1);
            const viewport = page.getViewport({ scale });
            const outputScale = Math.min(window.devicePixelRatio * 2, 3);
            // Render independently so an old page cannot paint over a newer selection.
            const buffer = document.createElement('canvas');
            buffer.width = Math.ceil(viewport.width * outputScale);
            buffer.height = Math.ceil(viewport.height * outputScale);
            await page.render({
                canvasContext: buffer.getContext('2d'),
                viewport: page.getViewport({ scale: scale * outputScale })
            }).promise;
            if (version !== this.renderVersion) return;
            canvas.width = buffer.width;
            canvas.height = buffer.height;
            canvas.parentElement.style.width = viewport.width + 'px';
            canvas.getContext('2d').drawImage(buffer, 0, 0);
            canvas.style.visibility = 'visible';
            this.viewport = viewport;
            this.showSignaturePreview();
            this.renderPlacedSignatures();
        } catch (error) {
            if (version === this.renderVersion) this.showError('Page unavailable. Please reopen the PDF.');
        } finally {
            if (version === this.renderVersion) container.removeAttribute('aria-busy');
        }
    }

    checkIfReadyToPreview() {
        if (this.pdfFile && this.signatureFiles.length > 0) {
            document.getElementById('previewSection').style.display = 'block';
            this.renderPlacedSignatures();
        }
    }

    showSignaturePreview() {
        if (!this.previewSignature.file || !this.viewport) return;
        
        const signaturePreview = document.getElementById('signaturePreview');
        
        // Create image element for signature
        const img = document.createElement('img');
        this.loadImage(img, this.previewSignature.file);
        
        signaturePreview.innerHTML = '';
        signaturePreview.appendChild(img);
        signaturePreview.classList.add('visible');
        
        this.updateSignaturePreview();
    }
    
    hideSignaturePreview() {
        const signaturePreview = document.getElementById('signaturePreview');
        signaturePreview.classList.remove('visible');
        signaturePreview.style.removeProperty('opacity');
        signaturePreview.innerHTML = '';
    }

    updateSignaturePreview() {
        const signaturePreview = document.getElementById('signaturePreview');
        
        if (!signaturePreview.classList.contains('visible')) return;
        
        if (!this.viewport) return;
        const { position } = this.previewSignature;
        this.setPosition(position.x, position.y);
        signaturePreview.style.opacity = this.previewSignature.opacity;
        
        // Ensure proper layering and interaction
        signaturePreview.style.pointerEvents = 'none';
        signaturePreview.style.zIndex = '15';
        signaturePreview.style.position = 'absolute';
    }

    handlePageChange(e) {
        this.currentPage = parseInt(e.target.value);
        this.renderPDF();
        this.updatePlacedSignaturesInfo();
    }

    handleSizeChange(e) {
        this.previewSignature.size = parseInt(e.target.value);
        document.getElementById('sizeValue').textContent = `${this.previewSignature.size}px`;
        this.updateSignaturePreview();
    }

    handleOpacityChange(e) {
        this.previewSignature.opacity = parseFloat(e.target.value);
        document.getElementById('opacityValue').textContent = `${Math.round(this.previewSignature.opacity * 100)}%`;
        this.updateSignaturePreview();
    }

    get placementWidth() {
        return Math.min(this.previewSignature.size, this.viewport.width, this.viewport.height * 2);
    }

    positionOverlay(element, { x, y }, size) {
        const { width, height } = this.viewport;
        element.style.left = (100 * x / width) + '%';
        element.style.top = (100 * y / height) + '%';
        element.style.width = (100 * size / width) + '%';
        element.style.height = (50 * size / height) + '%';
    }

    setPosition(x, y) {
        const size = this.placementWidth;
        this.previewSignature.position = {
            x: Math.max(0, Math.min(x, this.viewport.width - size)),
            y: Math.max(0, Math.min(y, this.viewport.height - size / 2))
        };
        this.positionOverlay(document.getElementById('signaturePreview'), this.previewSignature.position, size);
    }

    moveToPointer(event) {
        if (!this.previewSignature.file || !this.viewport) return false;
        const rect = event.currentTarget.getBoundingClientRect();
        this.setPosition(
            (event.clientX - rect.left) * this.viewport.width / rect.width - this.placementWidth / 2,
            (event.clientY - rect.top) * this.viewport.height / rect.height - this.placementWidth / 4
        );
        return true;
    }

    placeSignature() {
        const { x, y } = this.previewSignature.position;
        // Initialize page signatures if not exists
        if (!this.placedSignatures[this.currentPage]) {
            this.placedSignatures[this.currentPage] = [];
        }
        
        // Create signature data
        const signatureData = {
            id: `placed_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            file: this.previewSignature.file,
            position: { x, y },
            size: this.placementWidth,
            viewport: this.viewport,
            opacity: this.previewSignature.opacity,
            page: this.currentPage
        };
        
        // Add to placed signatures
        this.placedSignatures[this.currentPage].push(signatureData);
        
        // Re-render placed signatures
        this.renderPlacedSignatures();
        
        // Update placed signatures info
        this.updatePlacedSignaturesInfo();
        
        // Hide preview after placing
        this.hideSignaturePreview();
        
        // Clear active selection in library
        document.querySelectorAll('.signature-item').forEach(item => {
            item.classList.remove('active');
        });
        
        this.previewSignature.file = null;
        
        // Optional: Log placement for debugging
        if (window.DEBUG_SIGNATURES) {
            console.log(`Signature placed at canvas coordinates: (${x}, ${y}), size: ${this.previewSignature.size}`);
        }
    }
    
    renderPlacedSignatures() {
        const placedContainer = document.getElementById('placedSignatures');
        placedContainer.innerHTML = '';
        if (!this.viewport) return;
        
        // Render signatures for current page
        const pageSignatures = this.placedSignatures[this.currentPage] || [];
        
        pageSignatures.forEach(signature => {
            const signatureElement = this.createPlacedSignatureElement(signature);
            placedContainer.appendChild(signatureElement);
        });
    }
    
    createPlacedSignatureElement(signatureData) {
        const signatureEl = document.createElement('div');
        signatureEl.className = 'placed-signature';
        signatureEl.dataset.signatureId = signatureData.id;
        
        // Position exactly where it was placed
        signatureEl.style.position = 'absolute';
        this.positionOverlay(signatureEl, signatureData.position, signatureData.size);
        signatureEl.style.opacity = signatureData.opacity;
        signatureEl.style.zIndex = '5';
        
        // Image with precise fit
        const img = document.createElement('img');
        this.loadImage(img, signatureData.file);
        img.alt = 'Placed signature';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.style.pointerEvents = 'none'; // Allow click-through to signature element
        
        // Remove button
        const removeBtn = document.createElement('button');
        removeBtn.className = 'remove-signature';
        removeBtn.innerHTML = '×';
        removeBtn.title = 'Remove signature';
        removeBtn.onclick = (e) => {
            e.stopPropagation();
            this.removePlacedSignature(signatureData.id);
        };
        
        signatureEl.appendChild(img);
        signatureEl.appendChild(removeBtn);
        
        return signatureEl;
    }
    
    removePlacedSignature(signatureId) {
        // Find and remove signature from all pages
        Object.keys(this.placedSignatures).forEach(page => {
            this.placedSignatures[page] = this.placedSignatures[page].filter(
                sig => sig.id !== signatureId
            );
        });
        
        // Re-render signatures
        this.renderPlacedSignatures();
        this.updatePlacedSignaturesInfo();
    }
    
    updatePlacedSignaturesInfo() {
        const placedInfo = document.getElementById('placedSignaturesInfo');
        const placedList = document.getElementById('placedSignaturesList');
        
        // Count total placed signatures
        let totalSignatures = 0;
        Object.keys(this.placedSignatures).forEach(page => {
            totalSignatures += this.placedSignatures[page].length;
        });
        
        if (totalSignatures === 0) {
            placedInfo.style.display = 'none';
            return;
        }
        
        placedInfo.style.display = 'block';
        placedList.innerHTML = '';
        
        // Show signatures by page
        Object.keys(this.placedSignatures).forEach(page => {
            const pageSignatures = this.placedSignatures[page];
            if (pageSignatures.length > 0) {
                const pageInfo = document.createElement('div');
                pageInfo.className = 'placed-signature-item';
                pageInfo.textContent = `Page ${parseInt(page) + 1}: ${pageSignatures.length} signature(s)`;
                placedList.appendChild(pageInfo);
            }
        });
    }
    
    clearAllSignatures() {
        this.placedSignatures = {};
        this.renderPlacedSignatures();
        this.updatePlacedSignaturesInfo();
        this.hideSignaturePreview();
        this.previewSignature.file = null;
        
        // Clear active selection
        document.querySelectorAll('.signature-item').forEach(item => {
            item.classList.remove('active');
        });
    }

    async downloadSignedPDF() {
        if (!this.pdfFile) {
            this.showError('Please upload a PDF file.');
            return;
        }
        
        // Check if any signatures are placed
        let hasSignatures = false;
        Object.keys(this.placedSignatures).forEach(page => {
            if (this.placedSignatures[page].length > 0) {
                hasSignatures = true;
            }
        });
        
        if (!hasSignatures) {
            this.showError('Please place at least one signature on the PDF.');
            return;
        }

        try {
            const downloadBtn = document.getElementById('downloadBtn');
            const originalText = downloadBtn.innerHTML;
            downloadBtn.innerHTML = '<div class="loading"></div> Processing...';
            downloadBtn.disabled = true;

            // Each export starts from the original, even after removing a signature.
            const file = this.pdfFile;
            const placements = Object.values(this.placedSignatures).flat();
            const doc = await PDFLib.PDFDocument.load(await file.arrayBuffer());
            for (const { page, viewport, file: image, position, size, opacity } of placements) {
                const bytes = await image.arrayBuffer();
                const stamp = image.type === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
                // Match object-fit: contain and map the lower-left corner through this page's viewport.
                const { width, height } = stamp.scaleToFit(size, size / 2);
                const [x, y] = viewport.convertToPdfPoint(
                    position.x + (size - width) / 2,
                    position.y + (size / 2 + height) / 2
                );
                doc.getPage(page).drawImage(stamp, {
                    x, y, width: width / viewport.scale, height: height / viewport.scale,
                    rotate: PDFLib.degrees(viewport.rotation), opacity
                });
            }
            const pdfBytes = await doc.save();

            // Download
            const blob = new Blob([pdfBytes], { type: 'application/pdf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `signed_${file.name}`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            // Reset button
            downloadBtn.innerHTML = originalText;
            downloadBtn.disabled = false;

            this.showSuccess('PDF downloaded successfully! 🎉');

        } catch (error) {
            console.error('Error generating PDF:', error);
            this.showError('Failed to generate signed PDF. Please try again.');
            
            const downloadBtn = document.getElementById('downloadBtn');
            downloadBtn.innerHTML = '💾 Download Signed PDF';
            downloadBtn.disabled = false;
        }
    }

    reset() {
        this.pdfFile = null;
        this.signatureFiles = [];
        this.loadVersion++;
        this.renderVersion++;
        this.viewport = null;
        this.pdfJsDoc?.destroy();
        this.pdfJsDoc = null;
        this.currentPage = 0;
        this.placedSignatures = {};
        this.previewSignature = { file: null, position: { x: 100, y: 100 }, size: 150, opacity: 1 };
        this.activeSignatureIndex = 0;

        // Reset upload areas
        document.getElementById('pdfUpload').classList.remove('uploaded');
        document.getElementById('signatureUpload').classList.remove('uploaded');
        
        const pdfContent = document.querySelector('#pdfUpload .upload-content');
        pdfContent.innerHTML = `
            <div class="upload-icon">📄</div>
            <h3>Upload PDF Document</h3>
            <p>Drop your PDF here or click to browse</p>
        `;
        
        const signatureContent = document.querySelector('#signatureUpload .upload-content');
        signatureContent.innerHTML = `
            <div class="upload-icon">✍️</div>
            <h4>Add New Signature/Image</h4>
            <p>Drop PNG/JPG files here or click to browse</p>
        `;

        // Reset inputs
        document.getElementById('pdfInput').value = '';
        document.getElementById('signatureInput').value = '';
        document.getElementById('signatureSize').value = 150;
        document.getElementById('signatureOpacity').value = 1;
        document.getElementById('sizeValue').textContent = '150px';
        document.getElementById('opacityValue').textContent = '100%';

        // Clear signature library and placed signatures
        document.getElementById('signaturesList').style.display = 'none';
        document.getElementById('signaturesGrid').innerHTML = '';
        document.getElementById('placedSignaturesInfo').style.display = 'none';
        document.getElementById('placedSignatures').innerHTML = '';
        
        // Hide preview section
        document.getElementById('previewSection').style.display = 'none';
        
        // Hide signature preview
        this.hideSignaturePreview();

        this.showSuccess('Reset complete! Ready for new signatures and PDFs. ✨');
    }

    showError(message) {
        this.notify(message, true);
    }

    showSuccess(message) {
        this.notify(message, false);
    }

    notify(message, error) {
        const notice = document.getElementById('notice');
        notice.classList.toggle('error', error);
        notice.textContent = message;
        clearTimeout(this.noticeTimer);
        this.noticeTimer = setTimeout(() => { notice.textContent = ''; }, 6000);
    }
}

// Initialize the application when the page loads
document.addEventListener('DOMContentLoaded', () => {
    new PDFSignOMatic();
});

// Prevent dropping files outside either target from replacing the app.
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => event.preventDefault());
