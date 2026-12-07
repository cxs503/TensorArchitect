# frozen_string_literal: true
# TensorArchitect SketchUp Desktop exchange exporter, version 1.0.0.
# Install in SketchUp's Plugins directory, or load this file from the Ruby Console.
# Reads the open model only; it never saves or modifies the SKP.
# Official APIs and execution limits are documented in docs/SKETCHUP_EXCHANGE.md.

require 'sketchup.rb'
require 'json'
require 'digest'
require 'time'
require 'tempfile'

module TensorArchitect
  module SketchUpExchange
    VERSION = '1.0.0' unless const_defined?(:VERSION)
    INCH_TO_METRE = 0.0254 unless const_defined?(:INCH_TO_METRE)
    LIMITS = { objects: 30_000, vertices: 400_000, triangles: 400_000,
               depth: 32, bytes: 32 * 1024 * 1024, coordinate: 1_000_000.0 }.freeze unless const_defined?(:LIMITS)

    def self.clean_text(value, max = 500)
      text = value.to_s.encode(Encoding::UTF_8, invalid: :replace, undef: :replace)
      raise ArgumentError, 'A source name exceeds the exchange text limit.' if text.length > max
      # Control characters are not meaningful in one-line CAD names.
      text.gsub(/[\u0000-\u001f\u007f]/, ' ')
    end

    def self.pid(entity)
      id = entity.persistent_id.to_s
      raise ArgumentError, 'A source entity has no positive persistent ID.' unless /\A[1-9][0-9]*\z/.match?(id)
      id
    end

    def self.xyz(point)
      point.to_a.map(&:to_f)
    end

    # Basis sampling handles SketchUp's internal homogeneous scale conventions.
    # Local mesh coordinates become metres; only matrix translation is converted.
    def self.world_matrix(transformation)
      raw = transformation.to_a.map(&:to_f)
      unless raw.length == 16 && raw.all?(&:finite?) && [3, 7, 11].all? { |i| raw[i].zero? } && !raw[15].zero?
        raise ArgumentError, 'Perspective or invalid homogeneous transforms cannot be reduced to this affine exchange.'
      end
      origin = xyz(Geom::Point3d.new(0, 0, 0).transform(transformation))
      axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map do |coordinates|
        result = xyz(Geom::Point3d.new(*coordinates).transform(transformation))
        result.each_with_index.map { |value, i| value - origin[i] }
      end
      matrix = axes.flat_map { |axis| axis + [0.0] } + origin.map { |v| v * INCH_TO_METRE } + [1.0]
      raise ArgumentError, 'A component transform is outside the exchange limits.' unless matrix.all? { |v| v.finite? && v.abs <= LIMITS[:coordinate] }
      determinant = matrix[0] * (matrix[5] * matrix[10] - matrix[9] * matrix[6]) -
                    matrix[4] * (matrix[1] * matrix[10] - matrix[9] * matrix[2]) +
                    matrix[8] * (matrix[1] * matrix[6] - matrix[5] * matrix[2])
      scales = axes.map { |axis| Math.sqrt(axis.sum { |v| v * v }) }
      if scales.any? { |s| s < 1.0e-9 } || determinant.abs / scales.inject(:*) < 1.0e-12
        raise ArgumentError, 'A component transform is degenerate; repair it before export.'
      end
      matrix
    end

    def self.path_part(instance)
      { id: pid(instance), name: clean_text(instance.name),
        kind: instance.is_a?(Sketchup::Group) ? 'group' : 'component',
        tag: clean_text(instance.layer.name, 240),
        definitionGuid: clean_text(instance.definition.guid, 160) }
    end

    def self.material_record(material, source)
      return nil if material.nil?
      color = material.color
      texture = material.texture
      texture_record = nil
      if texture
        filename = File.basename(texture.filename.to_s.tr('\\', '/'))
        filename = 'embedded-texture' if filename.empty?
        texture_record = { fileName: clean_text(filename, 240),
                           widthMetres: texture.width.to_f * INCH_TO_METRE,
                           heightMetres: texture.height.to_f * INCH_TO_METRE }
      end
      { name: clean_text(material.name),
        color: [color.red / 255.0, color.green / 255.0, color.blue / 255.0, material.alpha.to_f],
        texture: texture_record, source: source }
    end

    def self.face_record(face, transform, instance_path, inherited_material)
      mesh = face.mesh(0)
      if mesh.count_points > LIMITS[:vertices] || mesh.count_polygons > LIMITS[:triangles]
        raise ArgumentError, 'A single face exceeds the intake mesh budget; no partial face was exported.'
      end
      points = mesh.points.map { |point| xyz(point) }
      # PolygonMesh indices are 1-based. A negative sign marks a hidden EDGE,
      # never a negative vertex index. Face.mesh supplies the actual tessellation
      # of the face including its inner loops; no fan triangulation is used.
      indices = mesh.polygons.flat_map do |polygon|
        raise ArgumentError, 'Face.mesh returned a non-triangle; export stopped without filling the polygon.' unless polygon.length == 3
        tri = polygon.map { |i| i.abs - 1 }
        raise ArgumentError, 'Face.mesh returned an invalid index.' unless tri.all? { |i| i >= 0 && i < points.length }
        a, b, c = tri.map { |i| points[i] }
        u = b.each_with_index.map { |v, i| v - a[i] }
        v = c.each_with_index.map { |x, i| x - a[i] }
        cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        alignment = cross.each_with_index.sum { |value, i| value * face.normal.to_a[i].to_f }
        raise ArgumentError, 'Face.mesh returned a degenerate triangle.' if alignment.abs < 1.0e-20
        alignment.negative? ? [tri[0], tri[2], tri[1]] : tri
      end
      raise ArgumentError, 'A source face has no triangles.' if indices.empty?
      local_positions = points.flatten.map { |v| v * INCH_TO_METRE }
      raise ArgumentError, 'Local coordinates exceed the exchange limits.' unless local_positions.all? { |v| v.finite? && v.abs <= LIMITS[:coordinate] }
      matrix = world_matrix(transform)
      world_points = points.map do |point|
        world = xyz(Geom::Point3d.new(*point).transform(transform)).map { |v| v * INCH_TO_METRE }
        raise ArgumentError, 'World coordinates exceed the exchange limits; use an explicit project origin.' unless world.all? { |v| v.finite? && v.abs <= LIMITS[:coordinate] }
        affine_world = (0..2).map do |i|
          matrix[i] * point[0] * INCH_TO_METRE + matrix[i + 4] * point[1] * INCH_TO_METRE + matrix[i + 8] * point[2] * INCH_TO_METRE + matrix[i + 12]
        end
        unless world.each_with_index.all? { |value, i| (value - affine_world[i]).abs <= 1.0e-8 + value.abs * 1.0e-10 }
          raise ArgumentError, 'Normalized affine transform does not reproduce the source geometry.'
        end
        world
      end
      area = indices.each_slice(3).sum do |tri|
        a, b, c = tri.map { |i| world_points[i] }
        u = b.each_with_index.map { |value, i| value - a[i] }
        v = c.each_with_index.map { |value, i| value - a[i] }
        cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        triangle_area = Math.sqrt(cross.sum { |value| value * value }) * 0.5
        raise ArgumentError, 'World-space triangle is degenerate at the current model origin or scale.' if triangle_area < 1.0e-18
        triangle_area
      end
      source_area = face.area(transform).to_f * INCH_TO_METRE * INCH_TO_METRE
      unless source_area.finite? && source_area.positive? && (area - source_area).abs <= [1.0e-10, source_area * 1.0e-8].max
        raise ArgumentError, 'Triangle area does not match the source face area, including its inner loops.'
      end
      path = instance_path.map { |instance| path_part(instance) }
      face_id = pid(face)
      front = face.material || inherited_material
      back = face.back_material || inherited_material
      { id: 'su:' + (path.map { |part| part[:id] } + [face_id]).join(':'),
        name: clean_text((path.map { |part| part[:name] }.reject(&:empty?) + ["Face #{face_id}"]).join(' / ')),
        tag: clean_text(face.layer.name, 240), sourceFaceId: face_id, instancePath: path, transform: matrix,
        positions: local_positions, indices: indices,
        frontMaterial: material_record(front, face.material ? 'face' : 'instance'),
        backMaterial: material_record(back, face.back_material ? 'face' : 'instance') }
    end

    def self.collect(model, include_hidden)
      objects = []
      counts = { vertices: 0, triangles: 0, hidden: 0 }
      omitted = Hash.new(0)
      walk = lambda do |entities, transform, instance_path, inherited_material, definitions|
        raise ArgumentError, 'Component nesting exceeds 32 levels.' if instance_path.length > LIMITS[:depth]
        entities.each do |entity|
          next unless entity.valid?
          if entity.is_a?(Sketchup::Group) || entity.is_a?(Sketchup::ComponentInstance)
            definition = entity.definition
            raise ArgumentError, 'Recursive component reference detected.' if definitions.include?(definition)
            # Pre-2026 SketchUp raises when drawing_element_visible? is given an
            # instance as the path leaf. Evaluate visibility only on FACE leaves;
            # their complete paths still include hidden parents and tags.
            walk.call(definition.entities, transform * entity.transformation,
                      instance_path + [entity], entity.material || inherited_material,
                      definitions + [definition])
          elsif entity.is_a?(Sketchup::Face)
            unless include_hidden || model.drawing_element_visible?(instance_path + [entity])
              counts[:hidden] += 1
              next
            end
            object = face_record(entity, transform, instance_path, inherited_material)
            objects << object
            counts[:vertices] += object[:positions].length / 3
            counts[:triangles] += object[:indices].length / 3
            if objects.length > LIMITS[:objects] || counts[:vertices] > LIMITS[:vertices] || counts[:triangles] > LIMITS[:triangles]
              raise ArgumentError, 'Model exceeds the intake budget. Split the project into explicit working sets; no partial export was written.'
            end
          else
            omitted[entity.typename] += 1
          end
        end
      end
      walk.call(model.entities, Geom::Transformation.new, [], nil, [])
      raise ArgumentError, 'The selected visibility scope contains no face geometry.' if objects.empty?
      diagnostics = [
        { severity: 'info', code: 'model-space-reference', message: 'Geometry is in the original model coordinate system; custom drawing axes and geographic coordinates have not been inferred.', count: 1 },
        { severity: 'warning', code: 'no-section-clipping', message: 'Active section-plane display cuts are not baked into geometry. Export contains complete source faces.', count: 1 },
        { severity: 'warning', code: 'texture-metadata-only', message: 'Material colors and texture names/scales are retained. Texture image files, UV maps and PBR channels are not exported.', count: 1 }
      ]
      diagnostics << { severity: 'info', code: 'hidden-faces-omitted', message: 'Face instances hidden by current model visibility settings were omitted.', count: counts[:hidden] } if counts[:hidden].positive?
      omitted.sort.each do |type, count|
        diagnostics << { severity: 'warning', code: 'unsupported-entity-' + type,
                         message: "#{type} entities are not part of this face-mesh exchange; no replacement geometry was invented.", count: count }
      end
      { objects: objects, diagnostics: diagnostics }
    end

    def self.export(path = nil, include_hidden: false)
      raise ArgumentError, 'include_hidden must be true or false.' unless [true, false].include?(include_hidden)
      model = Sketchup.active_model
      raise ArgumentError, 'SketchUp Desktop 2020 or later is required.' unless model.respond_to?(:drawing_element_visible?)
      source_path = model.path.to_s
      source_name = source_path.empty? ? 'Unsaved-model.skp' : File.basename(source_path)
      path ||= UI.savepanel('Export TensorArchitect reference model', nil, source_name.sub(/\.skp\z/i, '') + '.tensorarchitect-sketchup.json')
      return nil if path.nil?
      raise ArgumentError, 'Choose a .json destination. The SKP will not be overwritten.' unless /\.json\z/i.match?(path)
      collection = collect(model, include_hidden)
      title = model.name.to_s.strip
      title = File.basename(source_name, '.skp') if title.empty?
      hash = File.file?(source_path) ? Digest::SHA256.file(source_path).hexdigest : nil
      payload = {
        format: 'tensorarchitect-sketchup-exchange', version: 1,
        name: clean_text(title, 240), units: 'm', coordinateSystem: 'right-handed-z-up',
        source: { fileName: clean_text(source_name, 240), sketchupVersion: Sketchup.version,
                  exporterVersion: VERSION, exportedAt: Time.now.utc.iso8601,
                  modelGuid: clean_text(model.guid, 160), savedFileSHA256: hash,
                  modifiedSinceSave: model.modified?,
                  displayUnit: 'LengthUnit=' + model.options['UnitsOptions']['LengthUnit'].to_s },
        options: { visibility: include_hidden ? 'all' : 'visible', textures: 'metadata-only' },
        objects: collection[:objects], diagnostics: collection[:diagnostics]
      }
      json = JSON.generate(payload)
      raise ArgumentError, 'Exchange JSON exceeds 32 MiB. Split the project into explicit working sets.' if json.bytesize > LIMITS[:bytes]
      Tempfile.create([File.basename(path), '.tensorarchitect-tmp'], File.dirname(path)) do |file|
        file.binmode
        file.write(json)
        file.flush
        file.close
        File.rename(file.path, path)
      end
      UI.messagebox("Exported #{collection[:objects].length} face instances.\n#{path}\n\nThis is reference geometry, not an approved BIM or construction design.")
      path
    rescue StandardError => error
      UI.messagebox("TensorArchitect export stopped:\n#{error.message}")
      warn("TensorArchitect export: #{error.class}: #{error.message}")
      nil
    end

    unless file_loaded?(__FILE__)
      menu = UI.menu('Plugins').add_submenu('TensorArchitect')
      menu.add_item('Export visible reference geometry') { export(nil, include_hidden: false) }
      menu.add_item('Export all reference geometry') { export(nil, include_hidden: true) }
      file_loaded(__FILE__)
    end
  end
end
