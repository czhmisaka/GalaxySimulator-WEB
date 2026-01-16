/**
 * GPUComputationRenderer for Three.js - Fixed version with frame delay
 */

THREE.GPUComputationRenderer = function ( width, height, renderer ) {

	this.width = width;
	this.height = height;
	this.renderer = renderer;
	this.variables = [];

	var gl = renderer.getContext();
	this.isWebGL2 = ( window.WebGL2RenderingContext !== undefined && renderer instanceof window.WebGL2RenderingContext );

	// Check for extensions
	this.extFloat = gl.getExtension( "OES_texture_float" );
	this.extHalfFloat = gl.getExtension( "OES_texture_half_float" );
	
	// Use half float as fallback if full float not available
	this.textureType = this.extFloat ? THREE.FloatType : THREE.HalfFloatType;

	// Create separate scene and camera for GPU computation
	this.scene = new THREE.Scene();
	this.camera = new THREE.PerspectiveCamera( 50, 1, 0.1, 10 );
	this.camera.position.z = 1;

	var plane = new THREE.PlaneGeometry( 2, 2 );
	this.mutationPlane = new THREE.Mesh( plane, null );
	this.scene.add( this.mutationPlane );

};

THREE.GPUComputationRenderer.prototype = {

	addVariable: function ( variableName, fragmentShader, initialValueTexture ) {

		var material = new THREE.ShaderMaterial( {
			uniforms: {},
			vertexShader: [
				"void main() {",
				"    gl_Position = vec4( position, 1.0 );",
				"}"
			].join( "\n" ),
			fragmentShader: fragmentShader
		} );

		var variable = {
			name: variableName,
			initialValueTexture: initialValueTexture,
			material: material,
			dependencies: [],
			renderTargets: [ this.createRenderTarget(), this.createRenderTarget() ],
			currentIdx: 0
		};

		variable.renderTargets[ 0 ].texture.name = variableName + "Current";
		variable.renderTargets[ 1 ].texture.name = variableName + "Next";

		this.variables.push( variable );

		return variable;

	},

	setVariableDependencies: function ( variable, dependencies ) {

		variable.dependencies = dependencies;

	},

	init: function () {

		if ( this.variables.length === 0 ) return;

		var gpuCompute = this;
		var gl = gpuCompute.renderer.getContext();

		// Initialize render targets
		for ( var i = 0; i < gpuCompute.variables.length; i ++ ) {

			var variable = gpuCompute.variables[ i ];
			
			var width = variable.initialValueTexture.image.width;
			var height = variable.initialValueTexture.image.height;
			
			// Initialize first render target with actual data
			var rt = variable.renderTargets[ 0 ];
			gpuCompute.renderer.setRenderTarget( rt );
			gpuCompute.renderer.clear();
			
			if ( gpuCompute.isWebGL2 ) {
				var floatData = variable.initialValueTexture.image.data;
				gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, floatData );
			} else if ( gpuCompute.extFloat ) {
				var floatData = variable.initialValueTexture.image.data;
				gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.FLOAT, floatData );
			} else if ( gpuCompute.extHalfFloat ) {
				gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.HALF_FLOAT_OES, null );
			}

			// Initialize second render target empty
			var rt2 = variable.renderTargets[ 1 ];
			gpuCompute.renderer.setRenderTarget( rt2 );
			gpuCompute.renderer.clear();
			
			if ( gpuCompute.isWebGL2 ) {
				gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null );
			} else if ( gpuCompute.extFloat ) {
				gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.FLOAT, null );
			} else if ( gpuCompute.extHalfFloat ) {
				gl.texImage2D( gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.HALF_FLOAT_OES, null );
			}

		}

		// Unbind render target
		gpuCompute.renderer.setRenderTarget( null );

	},

	compute: function () {

		var gpuCompute = this;

		// Update all variables in order
		for ( var i = 0; i < gpuCompute.variables.length; i ++ ) {

			var variable = gpuCompute.variables[ i ];
			var material = variable.material;
			var uniforms = material.uniforms;

			// Bind dependency textures (use previous frame's results)
			if ( variable.dependencies && variable.dependencies.length > 0 ) {

				for ( var j = 0; j < variable.dependencies.length; j ++ ) {

					var dependency = variable.dependencies[ j ];
					var depIdx = (dependency.currentIdx + 1) % 2; // Use previous frame
					
					if ( uniforms[ dependency.name ] ) {
						uniforms[ dependency.name ].value = dependency.renderTargets[ depIdx ].texture;
					}

				}

			}

			// Set the mutation plane material
			gpuCompute.mutationPlane.material = material;

			// Render to next render target
			var nextIdx = (variable.currentIdx + 1) % 2;
			var nextRT = variable.renderTargets[ nextIdx ];
			gpuCompute.renderer.setRenderTarget( nextRT );
			gpuCompute.renderer.render( gpuCompute.scene, gpuCompute.camera );

			// Update current index
			variable.currentIdx = nextIdx;

		}

		// Unbind render target to avoid feedback loop
		gpuCompute.renderer.setRenderTarget( null );

	},

	// Get the result from previous frame (for safe reading)
	getCurrentRenderTarget: function ( variable ) {

		return variable.renderTargets[ variable.currentIdx ];

	},

	// Get the previous frame's result (for GPU computation inputs)
	getPreviousRenderTarget: function ( variable ) {

		return variable.renderTargets[ (variable.currentIdx + 1) % 2 ];

	},

	getAlternateRenderTarget: function ( variable ) {

		return variable.renderTargets[ 1 ];

	},

	createTexture: function () {

		var texture = new THREE.DataTexture( 
			new Float32Array( this.width * this.height * 4 ), 
			this.width, 
			this.height, 
			THREE.RGBAFormat, 
			THREE.FloatType 
		);
		texture.minFilter = THREE.NearestFilter;
		texture.magFilter = THREE.NearestFilter;
		texture.wrapS = THREE.ClampToEdgeWrapping;
		texture.wrapT = THREE.ClampToEdgeWrapping;
		texture.needsUpdate = true;

		return texture;

	},

	createRenderTarget: function () {

		return new THREE.WebGLRenderTarget( this.width, this.height, {
			minFilter: THREE.NearestFilter,
			magFilter: THREE.NearestFilter,
			format: THREE.RGBAFormat,
			type: this.textureType,
			depthBuffer: false,
			stencilBuffer: false,
			wrapS: THREE.ClampToEdgeWrapping,
			wrapT: THREE.ClampToEdgeWrapping
		} );

	}

};
