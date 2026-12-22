/** Plantillas del seed; se validan al insertarlas. */

const scale = (fieldKey: string, label: string, extra: object = {}) => ({
  fieldKey,
  type: 'scale',
  label,
  min: 1,
  max: 5,
  required: true,
  ...extra,
});

export const SEED_TEMPLATES = [
  {
    title: 'Satisfacción del paciente',
    industry: 'clínica',
    description: 'Experiencia del paciente después de su consulta.',
    fields: [
      scale('atencion', '¿Cómo calificas la atención del personal?'),
      scale('espera', '¿Cómo calificas el tiempo de espera?'),
      scale('claridad', '¿Qué tan claras fueron las explicaciones del médico?'),
      { fieldKey: 'recomienda', type: 'nps', label: '¿Qué tan probable es que nos recomiendes?' },
      { fieldKey: 'comentario', type: 'long_text', label: '¿Qué podríamos mejorar?' },
    ],
  },
  {
    title: 'Clima laboral',
    industry: 'recursos humanos',
    description: 'Pulso periódico del equipo.',
    fields: [
      scale('ambiente', '¿Cómo calificas el ambiente de trabajo?'),
      scale('liderazgo', '¿Te sientes apoyado por tu líder?'),
      scale('crecimiento', '¿Ves oportunidades de crecimiento?'),
      {
        fieldKey: 'carga',
        type: 'single_choice',
        label: '¿Cómo es tu carga de trabajo?',
        options: ['Baja', 'Adecuada', 'Alta', 'Excesiva'],
        required: true,
      },
      { fieldKey: 'sugerencia', type: 'long_text', label: '¿Qué cambiarías?' },
    ],
  },
  {
    title: 'CSAT de soporte',
    industry: 'soporte',
    description: 'Satisfacción con la atención de un caso de soporte.',
    fields: [
      scale('satisfaccion', '¿Qué tan satisfecho quedaste con la atención?'),
      { fieldKey: 'resuelto', type: 'yes_no', label: '¿Se resolvió tu problema?', required: true },
      {
        fieldKey: 'pendiente',
        type: 'long_text',
        label: '¿Qué quedó pendiente?',
        visibleIf: { fieldKey: 'resuelto', op: 'eq', value: false },
        requiredIf: { fieldKey: 'resuelto', op: 'eq', value: false },
      },
    ],
  },
  {
    title: 'NPS de agencia',
    industry: 'agencias',
    description: 'Recomendación y percepción de tus clientes.',
    fields: [
      {
        fieldKey: 'nps',
        type: 'nps',
        label: '¿Qué tan probable es que recomiendes nuestra agencia?',
        required: true,
      },
      { fieldKey: 'motivo', type: 'long_text', label: '¿Por qué diste esa puntuación?' },
      {
        fieldKey: 'servicios',
        type: 'multi_choice',
        label: '¿Qué servicios usas?',
        options: ['Redes sociales', 'Publicidad', 'Diseño', 'Desarrollo web', 'SEO'],
      },
    ],
  },
];
