#!/usr/bin/env python3
"""
Simple HTTP server to execute Python denoising script
Run: python3 denoise_server.py
Then the UI can automatically call Python via HTTP
"""

import http.server
import socketserver
import json
import os
import sys
import tempfile
import subprocess
from pathlib import Path
from urllib.parse import parse_qs
import email
from email import message_from_bytes

PORT = 8080

class DenoiseHandler(http.server.SimpleHTTPRequestHandler):
    def do_OPTIONS(self):
        """Handle CORS preflight"""
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

    def parse_multipart_form_data(self, content_type, content_length):
        """Parse multipart form data manually"""
        boundary = None
        for part in content_type.split(';'):
            part = part.strip()
            if part.startswith('boundary='):
                boundary = part[9:].strip('"')
                break
        
        if not boundary:
            raise ValueError("No boundary found in Content-Type")
        
        # Read the entire body
        body = self.rfile.read(content_length)
        
        # Split by boundary
        parts = body.split(f'--{boundary}'.encode())
        
        form_data = {}
        file_data = None
        file_filename = None
        
        for part in parts:
            if not part.strip() or part.strip() == b'--':
                continue
            
            # Split header and body
            if b'\r\n\r\n' in part:
                header_part, body_part = part.split(b'\r\n\r\n', 1)
            elif b'\n\n' in part:
                header_part, body_part = part.split(b'\n\n', 1)
            else:
                continue
            
            # Remove trailing boundary markers
            body_part = body_part.rstrip(b'\r\n--\r\n').rstrip(b'\n--\n')
            
            # Parse headers
            headers = {}
            for line in header_part.decode('utf-8', errors='ignore').split('\n'):
                if ':' in line:
                    key, value = line.split(':', 1)
                    headers[key.strip().lower()] = value.strip()
            
            # Check if this is a file or form field
            content_disposition = headers.get('content-disposition', '')
            if 'filename=' in content_disposition:
                # This is a file
                filename_start = content_disposition.find('filename="') + 10
                filename_end = content_disposition.find('"', filename_start)
                if filename_end > filename_start:
                    file_filename = content_disposition[filename_start:filename_end]
                    file_data = body_part
            elif 'name=' in content_disposition:
                # This is a form field
                name_start = content_disposition.find('name="') + 6
                name_end = content_disposition.find('"', name_start)
                if name_end > name_start:
                    field_name = content_disposition[name_start:name_end]
                    form_data[field_name] = body_part.decode('utf-8', errors='ignore').strip()
        
        return form_data, file_data, file_filename

    def do_POST(self):
        """Handle POST request for denoising"""
        if self.path != '/denoise':
            self.send_error(404, "Not found")
            return

        try:
            # Get content length
            content_length = int(self.headers.get('Content-Length', 0))
            if content_length == 0:
                self.send_error(400, "No content")
                return

            # Parse multipart form data
            content_type = self.headers.get('Content-Type', '')
            if not content_type.startswith('multipart/form-data'):
                self.send_error(400, "Invalid content type")
                return

            form_data, file_data, file_filename = self.parse_multipart_form_data(content_type, content_length)

            if not file_data or not file_filename:
                self.send_error(400, "No file provided")
                return

            # Get parameters with defaults
            eps = float(form_data.get('eps', '0.02'))
            min_samples = int(form_data.get('min_samples', '3'))
            filter_size = int(form_data.get('filter_size', '1000'))
            voxel_size_str = form_data.get('voxel_size', '')
            voxel_size = float(voxel_size_str) if voxel_size_str else None
            use_voxel_mask = form_data.get('use_voxel_mask', 'true').lower() == 'true'

            # Save input file to temp directory
            script_dir = Path(__file__).parent
            temp_dir = script_dir / 'temp_denoise'
            temp_dir.mkdir(exist_ok=True)

            input_filename = file_filename
            if not input_filename.endswith('.ply'):
                input_filename += '.ply'

            input_path = temp_dir / input_filename
            output_filename = input_filename.replace('_input', '_output').replace('input', 'output')
            if not output_filename.endswith('.ply'):
                output_filename = output_filename.replace('.ply', '') + '_output.ply'
            output_path = temp_dir / output_filename

            # Write input file
            with open(input_path, 'wb') as f:
                f.write(file_data)

            print(f"Received file: {input_filename} ({os.path.getsize(input_path)} bytes)")
            print(f"Parameters: eps={eps}, min_samples={min_samples}, filter_size={filter_size}, voxel_size={voxel_size}, use_voxel_mask={use_voxel_mask}")

            # Build Python command
            # Script should be in the same directory as this server
            script_path = script_dir / 'cluster_gaussian_splatting_voxel_fast.py'
            if not script_path.exists():
                # Try parent directory (in case script is in root of supersplat)
                script_path = script_dir.parent.parent / 'cluster_gaussian_splatting_voxel_fast.py'
            cmd = [
                'python3',
                str(script_path),
                str(input_path),
                str(output_path),
                '--eps', str(eps),
                '--min-samples', str(min_samples),
                '--filter-size', str(filter_size),
                '--n-jobs', '1'
            ]
            if voxel_size:
                cmd.extend(['--voxel-size', str(voxel_size)])
            if not use_voxel_mask:
                cmd.append('--no-voxel-mask')

            print(f"Executing: {' '.join(cmd)}")

            # Execute Python script
            try:
                result = subprocess.run(
                    cmd,
                    cwd=str(script_dir),
                    capture_output=True,
                    text=True,
                    timeout=300  # 5 minute timeout
                )

                # Log output
                if result.stdout:
                    print('Python stdout:', result.stdout)
                if result.stderr:
                    print('Python stderr:', result.stderr)

                if result.returncode != 0:
                    error_msg = f"Python script failed with exit code {result.returncode}"
                    if result.stderr:
                        error_msg += f": {result.stderr[:500]}"
                    raise Exception(error_msg)

            except subprocess.TimeoutExpired:
                raise Exception("Python script timed out after 5 minutes")
            except Exception as e:
                print(f"Error executing Python: {e}")
                raise

            # Verify output file exists
            if not output_path.exists():
                raise Exception(f"Output file not created: {output_path}")

            output_size = os.path.getsize(output_path)
            input_size = os.path.getsize(input_path)

            print(f"Input: {input_size} bytes -> Output: {output_size} bytes")

            if output_size == 0:
                raise Exception("Output file is empty!")

            if output_size >= input_size * 0.99:
                print(f"WARNING: Output file size ({output_size}) is similar to input size ({input_size}). Denoising may not have worked.")

            # Read output file (Python has already saved it to temp_denoise/)
            print(f"Reading processed file from: {output_path}")
            with open(output_path, 'rb') as f:
                output_data = f.read()

            print(f"File read successfully: {len(output_data)} bytes")
            print(f"Sending file to UI for automatic loading...")

            # Send response with the processed file
            self.send_response(200)
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Disposition', f'attachment; filename="{output_filename}"')
            self.send_header('Content-Length', str(len(output_data)))
            self.end_headers()
            self.wfile.write(output_data)

            print(f"✓ Successfully sent {len(output_data)} bytes to UI")
            print(f"✓ File will be automatically loaded: {output_filename}")

        except Exception as e:
            print(f"Error: {e}")
            import traceback
            traceback.print_exc()
            
            error_response = json.dumps({'error': str(e)}).encode()
            self.send_response(500)
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(error_response)))
            self.end_headers()
            self.wfile.write(error_response)

    def log_message(self, format, *args):
        """Override to use print instead of stderr"""
        print(f"[{self.address_string()}] {format % args}")


def main():
    """Start the HTTP server"""
    with socketserver.TCPServer(("", PORT), DenoiseHandler) as httpd:
        print(f"Denoising server running on http://localhost:{PORT}")
        print("The UI can now automatically execute Python denoising!")
        print("Press Ctrl+C to stop the server")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down server...")
            httpd.shutdown()


if __name__ == '__main__':
    main()

