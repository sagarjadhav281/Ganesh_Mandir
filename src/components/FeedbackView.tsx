import React, { useState } from 'react';
import {
  Language,
  DevoteeFeedback,
} from '../types';

interface FeedbackProps {
  lang: Language;
  feedbacks: DevoteeFeedback[];
  isAdmin: boolean;
  onSubmitFeedback: (
    fb: Omit<DevoteeFeedback, 'id' | 'status' | 'createdAt'>
  ) => Promise<void>;
  onUpdateFeedbackStatus: (
    fb: DevoteeFeedback,
    status: DevoteeFeedback['status']
  ) => Promise<void>;
  showToast: (msg: string) => void;
}

const FEEDBACK_TOPICS: {
  id: DevoteeFeedback['topic'];
  icon: string;
  labelMr: string;
  labelEn: string;
}[] = [
  {
    id: 'darshan_queue',
    icon: 'groups',
    labelMr: 'दर्शन रांग व गर्दी व्यवस्थापन',
    labelEn: 'Darshan Queue & Crowd Management',
  },
  {
    id: 'mahaprasad_cleanliness',
    icon: 'clean_hands',
    labelMr: 'महाप्रसाद व परिसर स्वच्छता',
    labelEn: 'Mahaprasad & Cleanliness',
  },
  {
    id: 'security_cctv',
    icon: 'shield',
    labelMr: 'सुरक्षा, सीसीटीव्ही व स्वयंसेवक',
    labelEn: 'Security, CCTV & Volunteers',
  },
  {
    id: 'senior_children',
    icon: 'accessible_forward',
    labelMr: 'ज्येष्ठ नागरिक / बालके सुविधा',
    labelEn: 'Senior Citizen & Child Facilities',
  },
  {
    id: 'sound_traffic',
    icon: 'traffic',
    labelMr: 'ध्वनी व वाहनतळ नियंत्रण',
    labelEn: 'Sound Levels & Parking Control',
  },
  {
    id: 'appreciation_other',
    icon: 'favorite',
    labelMr: 'कौतुक / इतर मोलाच्या सूचना',
    labelEn: 'Appreciation & Other Suggestions',
  },
];

const DEVOTEE_TYPES: {
  id: DevoteeFeedback['devoteeType'];
  labelMr: string;
  labelEn: string;
}[] = [
  { id: 'local_resident', labelMr: 'स्थानिक रहिवासी', labelEn: 'Local Resident' },
  { id: 'visiting_devotee', labelMr: 'इतर भागातील भाविक', labelEn: 'Visiting Devotee' },
  { id: 'donor', labelMr: 'देणगीदार / प्रायोजक', labelEn: 'Donor / Patron' },
  { id: 'senior_citizen', labelMr: 'ज्येष्ठ नागरिक / दिव्यांग', labelEn: 'Senior Citizen' },
];

/**
 * Recreates `x_feedback_form` Stitch screen (`गणेशोत्सव भाविक अभिप्राय`).
 */
export const FeedbackView: React.FC<FeedbackProps> = ({
  lang,
  feedbacks,
  isAdmin,
  onSubmitFeedback,
  onUpdateFeedbackStatus,
  showToast,
}) => {
  const [rating, setRating] = useState<number>(5);
  const [topic, setTopic] = useState<DevoteeFeedback['topic']>('darshan_queue');
  const [devoteeType, setDevoteeType] =
    useState<DevoteeFeedback['devoteeType']>('local_resident');
  const [devoteeName, setDevoteeName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (message.trim().length < 3) {
      showToast(
        lang === 'mr'
          ? 'कृपया आपला अभिप्राय किंवा सूचना किमान ३ अक्षरांत लिहा.'
          : 'Please enter your feedback message.'
      );
      return;
    }
    setIsSubmitting(true);
    try {
      await onSubmitFeedback({
        rating,
        topic,
        devoteeType,
        devoteeName: devoteeName.trim().slice(0, 120),
        contactPhone: contactPhone.trim().slice(0, 25),
        message: message.trim().slice(0, 1000),
      });
      setMessage('');
      setDevoteeName('');
      setContactPhone('');
      showToast(
        lang === 'mr'
          ? 'धन्यवाद! तुमचा अभिप्राय मंडळ कार्यकारिणीकडे सुरक्षितपणे नोंदवला गेला आहे.'
          : 'Thank you! Your feedback has been recorded for the Mandal committee.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      {/* Festive Top Banner matching x_feedback_form/code.html */}
      <div className="bg-gradient-to-br from-[#a43700] via-[#cd4700] to-[#feb300] rounded-2xl p-6 text-white shadow-md relative overflow-hidden">
        <div className="flex items-center gap-2 text-xs font-bold text-[#fff8e1] mb-2">
          <span className="material-symbols-outlined text-[16px]">support_agent</span>
          <span>
            {lang === 'mr'
              ? '२४x७ थेट सेवा कक्ष'
              : '24x7 Active Devotee Seva & Feedback Desk'}
          </span>
        </div>
        <h2 className="text-2xl font-extrabold tracking-tight">
          {lang === 'mr'
            ? 'तुमचा अभिप्राय — बाप्पाच्या सेवेत आमची सुधारणा!'
            : 'Your Feedback Helps Us Serve Bappa & Devotees Better!'}
        </h2>
        <p className="text-xs sm:text-sm text-[#ffdbcf] mt-1 leading-relaxed">
          {lang === 'mr'
            ? 'उत्सव काळात दर्शन रांग, महाप्रसाद, स्वच्छता, सुरक्षा किंवा इतर आयोजनाबाबत आपले मत अथवा मौल्यवान सूचना नोंदवा.'
            : 'Share your experience or suggestions regarding Darshan queues, Mahaprasad, cleanliness, safety, or sound management.'}
        </p>

        <div className="flex items-center gap-4 mt-4 pt-3 border-t border-white/20 text-xs font-semibold text-white/95">
          <span className="flex items-center gap-1">
            <span className="material-symbols-outlined text-[16px] text-[#ffdeac]">verified</span>
            <span>{lang === 'mr' ? 'तातडीने दखल' : 'Immediate Action'}</span>
          </span>
          <span className="flex items-center gap-1">
            <span className="material-symbols-outlined text-[16px] text-[#ffdeac]">
              privacy_tip
            </span>
            <span>
              {lang === 'mr'
                ? 'गोपनीय नोंद (नाव न नोंदवताही पाठवू शकता)'
                : 'Confidential (Anonymous allowed)'}
            </span>
          </span>
        </div>
      </div>

      {/* Feedback Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl p-6 border border-[#efe8dc] shadow-xs space-y-5"
      >
        {/* 1. Rating */}
        <div className="space-y-2">
          <label className="block text-sm font-bold text-[#171c23]">
            {lang === 'mr'
              ? '१. उत्सव व्यवस्थापनाबद्दल आपला एकूण अनुभव कसा होता? *'
              : '1. How was your overall experience at the Utsav Mandap? *'}
          </label>
          <div className="grid grid-cols-5 gap-2">
            {[
              { val: 1, labelMr: 'सुधारणा हवी', labelEn: 'Needs Work' },
              { val: 2, labelMr: 'साधारण', labelEn: 'Fair' },
              { val: 3, labelMr: 'चांगले', labelEn: 'Good' },
              { val: 4, labelMr: 'उत्तम', labelEn: 'Very Good' },
              { val: 5, labelMr: 'अतिशय उत्कृष्ट', labelEn: 'Excellent' },
            ].map((r) => (
              <button
                key={r.val}
                type="button"
                onClick={() => setRating(r.val)}
                className={`p-3 rounded-xl border text-center transition-all cursor-pointer ${
                  rating === r.val
                    ? 'bg-[#e65100] text-white border-[#a43700] shadow-xs'
                    : 'bg-[#f8f5ee] text-[#171c23] border-[#e2d9cc] hover:bg-[#fff8e1]'
                }`}
              >
                <div className="text-lg font-extrabold">{r.val} ★</div>
                <div className="text-[11px] font-medium mt-0.5 truncate">
                  {lang === 'mr' ? r.labelMr : r.labelEn}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* 2. Topic Selection */}
        <div className="space-y-2">
          <label className="block text-sm font-bold text-[#171c23]">
            {lang === 'mr'
              ? '२. कोणत्या विभागाबाबत आपली सूचना आहे? *'
              : '2. Select Feedback Area / Department *'}
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {FEEDBACK_TOPICS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTopic(t.id)}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-all cursor-pointer ${
                  topic === t.id
                    ? 'bg-[#a43700] text-white border-[#a43700]'
                    : 'bg-[#fcfbf7] hover:bg-[#f8f5ee] text-[#171c23] border-[#e2d9cc]'
                }`}
              >
                <span className="material-symbols-outlined text-[20px] shrink-0">{t.icon}</span>
                <span className="text-xs font-bold">
                  {lang === 'mr' ? t.labelMr : t.labelEn}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* 3. Devotee Details (Optional) */}
        <div className="space-y-3 pt-2 border-t border-[#efe8dc]">
          <div className="flex items-center justify-between">
            <label className="text-sm font-bold text-[#171c23]">
              {lang === 'mr' ? '३. भाविक तपशील (ऐच्छिक)' : '3. Devotee Details (Optional)'}
            </label>
            <span className="text-xs text-[#5a4138]">
              {lang === 'mr' ? 'नाव न नोंदवताही पाठवू शकता' : 'You may submit anonymously'}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {DEVOTEE_TYPES.map((dt) => (
              <button
                key={dt.id}
                type="button"
                onClick={() => setDevoteeType(dt.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                  devoteeType === dt.id
                    ? 'bg-[#e65100] text-white'
                    : 'bg-[#f8f5ee] text-[#5a4138] border border-[#e2d9cc]'
                }`}
              >
                {lang === 'mr' ? dt.labelMr : dt.labelEn}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#5a4138] mb-1">
                {lang === 'mr' ? 'पूर्ण नाव (ऐच्छिक)' : 'Full Name (Optional)'}
              </label>
              <input
                type="text"
                value={devoteeName}
                onChange={(e) => setDevoteeName(e.target.value)}
                placeholder={lang === 'mr' ? 'आपले नाव' : 'Your Name'}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5a4138] mb-1">
                {lang === 'mr'
                  ? 'संपर्क क्र. / व्हॉट्सॲप (माहिती हवी असल्यास)'
                  : 'Mobile / WhatsApp (If follow-up needed)'}
              </label>
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+91 98200 12345"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#e2d9cc] text-sm"
              />
            </div>
          </div>
        </div>

        {/* 4. Detailed Message */}
        <div>
          <label className="block text-sm font-bold text-[#171c23] mb-1">
            {lang === 'mr' ? '४. सविस्तर मत व सूचना *' : '4. Detailed Suggestion or Experience *'}
          </label>
          <textarea
            rows={4}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              lang === 'mr'
                ? 'आपला अनुभव, कौतुक किंवा सुधारणेसाठीची सूचना येथे लिहा...'
                : 'Write your experience, appreciation, or suggestion for the committee...'
            }
            className="w-full p-3.5 rounded-xl border border-[#e2d9cc] text-sm focus:outline-none focus:border-[#e65100]"
          />
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full py-3.5 px-6 rounded-full bg-[#e65100] hover:bg-[#bf360c] text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <span className="material-symbols-outlined text-[20px]">send</span>
          <span>
            {isSubmitting
              ? lang === 'mr'
                ? 'अभिप्राय पाठवला जात आहे...'
                : 'Submitting Feedback...'
              : lang === 'mr'
              ? 'अभिप्राय मंडळाकडे पाठवा'
              : 'Submit Devotee Feedback'}
          </span>
        </button>
      </form>

      {/* Admin-Only Feedback Review List */}
      {isAdmin && (
        <div className="bg-white rounded-2xl p-6 border border-[#efe8dc] shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-[#efe8dc] pb-3">
            <h3 className="font-bold text-base text-[#171c23]">
              {lang === 'mr'
                ? `समिती अभिप्राय पुनरावलोकन कक्ष (${feedbacks.length})`
                : `Committee Feedback Review Queue (${feedbacks.length})`}
            </h3>
            <span className="text-xs font-semibold text-[#a43700]">
              {lang === 'mr' ? 'केवळ पदाधिकाऱ्यांना दृश्यमान' : 'Visible only to Admins'}
            </span>
          </div>

          {feedbacks.length === 0 ? (
            <p className="text-xs text-[#5a4138]">
              {lang === 'mr' ? 'अद्याप कोणताही अभिप्राय प्राप्त नाही.' : 'No feedback entries yet.'}
            </p>
          ) : (
            <div className="divide-y divide-[#efe8dc]">
              {feedbacks.map((fb) => (
                <div key={fb.id} className="py-3.5 flex flex-col sm:flex-row justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-bold">
                      <span className="text-[#e65100]">{fb.rating} ★</span>
                      <span className="text-[#171c23]">
                        {fb.devoteeName || (lang === 'mr' ? 'अनामिक भाविक' : 'Anonymous Devotee')}
                      </span>
                      {fb.contactPhone && (
                        <span className="font-mono text-[#5a4138]">• {fb.contactPhone}</span>
                      )}
                    </div>
                    <p className="text-sm text-[#171c23]">{fb.message}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={fb.status}
                      onChange={(e) =>
                        onUpdateFeedbackStatus(fb, e.target.value as DevoteeFeedback['status'])
                      }
                      className="px-3 py-1.5 rounded-lg border border-[#e2d9cc] text-xs font-bold bg-[#fcfbf7]"
                    >
                      <option value="new">{lang === 'mr' ? 'नवीन' : 'New'}</option>
                      <option value="acknowledged">{lang === 'mr' ? 'दखल घेतली' : 'Acknowledged'}</option>
                      <option value="resolved">{lang === 'mr' ? 'निराकरण पूर्ण' : 'Resolved'}</option>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
